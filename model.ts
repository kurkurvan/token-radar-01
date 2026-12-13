// Token Launch Radar model (token-radar-01). Standard library only, deterministic.
//
// Pipeline, all derived from the sealed snapshot's own figures (no hardcoded names):
//   1. Audit: every protocol is partitioned into token-recorded / wrapped-staked-bridge-CEX
//      excluded / version-named / pre-token eligible. The board is the whole eligible set
//      (198 rows on this snapshot: 40 watchlist + 20 above-floor protocols the house list
//      leaves out, inferred parent-linked and odds-discounted + 138 below the floor).
//   2. Token odds: L2 logistic regression on 518 dated peers (token recorded vs records
//      no token). Features: age + hinges at 1/2/4 years, log10 TVL, 7d change winsorised
//      at +/-40pp, category token-rate (shrinkage 10), primary-chain one-hot (top 8),
//      multi-chain rate (shrinkage 20). Category/multi rates are refit inside every
//      evaluation fold, so out-of-fold metrics carry no target leakage.
//   3. Launch value: Huber regression of log10 market cap on 94 priced peers
//      (listed_at present, mcap > $50k dust floor): log10 TVL, category mean log-mcap
//      (shrinkage 10), log10 chain count.
//   4. Implied value = odds x launch value. Rank 1 is the highest implied value.
//   5. Farm economics: reward EV = implied x 5% farmer allocation x activity share,
//      share = clamp(sqrt(position/2500) x category weight, .5, 2) / clamp(TVL/39000,
//      2000, 120000) qualifying wallets. Costs are chain gas for every planned tx plus
//      5%/yr gross carry. "Farm now" only when net >= $75/active hour AND net > carry.

export interface SnapshotProtocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: SnapshotProtocol[]; watchlist: string[] }

export function parseSnapshot(text: string): Snapshot {
  const s = JSON.parse(text) as Snapshot;
  if (!Array.isArray(s.protocols) || !Array.isArray(s.watchlist) || typeof s.as_of !== 'string') {
    throw new Error('snapshot shape not recognised');
  }
  return s;
}

// ---------- classification ----------
const BAD_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_RE = /\b(wrapped|staked|staking)\b/i;
export const recordsToken = (p: SnapshotProtocol): boolean => p.gecko_id !== null || p.symbol !== null;
const excludedKind = (p: SnapshotProtocol): boolean =>
  (p.category !== null && BAD_CATS.has(p.category)) || WRAPPED_RE.test(p.name) || EXCHANGES.some((e) => p.name.startsWith(e));
const versionNamed = (p: SnapshotProtocol): boolean => VERSION_RE.test(p.name);
export const eligible = (p: SnapshotProtocol): boolean => !recordsToken(p) && !excludedKind(p) && !versionNamed(p);

export interface Audit { total: number; token: number; excluded: number; version: number; ranked: number }
export function auditSnapshot(s: Snapshot): Audit {
  let token = 0, excluded = 0, version = 0, ranked = 0;
  for (const p of s.protocols) {
    if (recordsToken(p)) token++;
    else if (excludedKind(p)) excluded++;
    else if (versionNamed(p)) version++;
    else ranked++;
  }
  return { total: s.protocols.length, token, excluded, version, ranked };
}

// ---------- small numerics ----------
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const sigmoid = (z: number): number => 1 / (1 + Math.exp(-clamp(z, -35, 35)));
const logit = (p: number): number => Math.log(clamp(p, 1e-6, 1 - 1e-6) / (1 - clamp(p, 1e-6, 1 - 1e-6)));
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]! || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / d;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((row, i) => row[n]! / (row[i]! || 1e-12));
}
interface Fitted { beta: number[]; mu: number[]; sd: number[] }
function standardise(X: number[][]): { Z: number[][]; mu: number[]; sd: number[] } {
  const d = X[0]!.length, mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  for (const x of X) for (let j = 0; j < d; j++) mu[j] += x[j]! / X.length;
  for (const x of X) for (let j = 0; j < d; j++) sd[j] += (x[j]! - mu[j]) ** 2 / X.length;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  return { Z: X.map((x) => x.map((v, j) => (v - mu[j]) / sd[j])), mu, sd };
}
const applyFit = (f: Fitted, x: number[]): number =>
  f.beta[0]! + x.reduce((acc, v, j) => acc + f.beta[j + 1]! * ((v - f.mu[j]!) / f.sd[j]!), 0);

/** L2 logistic regression by IRLS; intercept unpenalised. */
function fitLogistic(X: number[][], y: number[], lambda: number): Fitted {
  const { Z, mu, sd } = standardise(X), d = X[0]!.length;
  let beta = new Array(d + 1).fill(0);
  for (let iter = 0; iter < 60; iter++) {
    const H = Array.from({ length: d + 1 }, () => new Array(d + 1).fill(0));
    const g = new Array(d + 1).fill(0);
    for (let i = 0; i < Z.length; i++) {
      const row = [1, ...Z[i]!];
      const p = sigmoid(row.reduce((a, v, j) => a + v * beta[j]!, 0));
      const w = Math.max(p * (1 - p), 1e-9);
      for (let a = 0; a <= d; a++) {
        g[a] += row[a]! * (p - y[i]!);
        for (let b = 0; b <= d; b++) H[a]![b] += w * row[a]! * row[b]!;
      }
    }
    for (let a = 1; a <= d; a++) { H[a]![a] += lambda; g[a] += lambda * beta[a]!; }
    const step = solve(H, g);
    beta = beta.map((v, j) => v - step[j]!);
    if (Math.max(...step.map(Math.abs)) < 1e-10) break;
  }
  return { beta, mu, sd };
}

/** Huber regression (delta in log10 units) by IRLS with a small ridge. */
function fitHuber(X: number[][], y: number[], delta: number, lambda: number): Fitted {
  const { Z, mu, sd } = standardise(X), d = X[0]!.length;
  let beta = new Array(d + 1).fill(0);
  beta[0] = y.reduce((a, v) => a + v, 0) / y.length;
  for (let iter = 0; iter < 80; iter++) {
    const H = Array.from({ length: d + 1 }, () => new Array(d + 1).fill(0));
    const g = new Array(d + 1).fill(0);
    for (let i = 0; i < Z.length; i++) {
      const row = [1, ...Z[i]!];
      const r = row.reduce((a, v, j) => a + v * beta[j]!, 0) - y[i]!;
      const w = Math.abs(r) <= delta ? 1 : delta / Math.abs(r);
      for (let a = 0; a <= d; a++) {
        g[a] += w * row[a]! * r;
        for (let b = 0; b <= d; b++) H[a]![b] += w * row[a]! * row[b]!;
      }
    }
    for (let a = 1; a <= d; a++) { H[a]![a] += lambda; g[a] += lambda * beta[a]!; }
    const step = solve(H, g);
    beta = beta.map((v, j) => v - step[j]!);
    if (Math.max(...step.map(Math.abs)) < 1e-12) break;
  }
  return { beta, mu, sd };
}

// ---------- features ----------
function ageYears(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  return (Date.parse(asOf) - Date.parse(listedAt)) / (365.25 * 86_400_000);
}
interface OddsContext { globalRate: number; catRate: Map<string, number>; multiRate: Map<boolean, number>; topChains: string[]; medianAge: number }
function oddsContext(peers: SnapshotProtocol[], fixedTop?: string[]): OddsContext {
  const globalRate = peers.filter(recordsToken).length / peers.length;
  const cat = new Map<string, [number, number]>();
  const multi = new Map<boolean, [number, number]>([[false, [0, 0]], [true, [0, 0]]]);
  const chainCount = new Map<string, number>();
  const ages: number[] = [];
  for (const p of peers) {
    const y = recordsToken(p) ? 1 : 0, key = p.category ?? '(none)';
    const c = cat.get(key) ?? [0, 0]; c[0] += y; c[1]++; cat.set(key, c);
    const m = multi.get(p.chains.length > 1)!; m[0] += y; m[1]++;
    if (p.chains[0]) chainCount.set(p.chains[0], (chainCount.get(p.chains[0]) ?? 0) + 1);
    const a = ageYears('2026-11-14', p.listed_at); if (a !== null) ages.push(a);
  }
  ages.sort((a, b) => a - b);
  return {
    globalRate,
    catRate: new Map([...cat].map(([k, [s, n]]) => [k, (s + 10 * globalRate) / (n + 10)])),
    multiRate: new Map([...multi].map(([k, [s, n]]) => [k, (s + 20 * globalRate) / (n + 20)])),
    topChains: fixedTop ?? [...chainCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([c]) => c),
    medianAge: ages[Math.floor(ages.length / 2)] ?? 1.5,
  };
}
function oddsFeatures(p: SnapshotProtocol, asOf: string, ctx: OddsContext): number[] {
  const age = ageYears(asOf, p.listed_at) ?? ctx.medianAge;
  return [
    age, Math.max(0, age - 1), Math.max(0, age - 2), Math.max(0, age - 4),
    Math.log10(Math.max(p.tvl_usd, 1)),
    clamp(p.change_7d ?? 0, -40, 40),
    logit(ctx.catRate.get(p.category ?? '(none)') ?? ctx.globalRate),
    logit(ctx.multiRate.get(p.chains.length > 1) ?? ctx.globalRate),
    ...ctx.topChains.map((c) => (p.chains[0] === c ? 1 : 0)),
  ];
}
interface ValueContext { globalMean: number; catMean: Map<string, number> }
function valueContext(peers: SnapshotProtocol[]): ValueContext {
  const globalMean = peers.reduce((a, p) => a + Math.log10(p.mcap_usd!), 0) / peers.length;
  const cat = new Map<string, [number, number]>();
  for (const p of peers) {
    const key = p.category ?? '(none)', c = cat.get(key) ?? [0, 0];
    c[0] += Math.log10(p.mcap_usd!); c[1]++; cat.set(key, c);
  }
  return { globalMean, catMean: new Map([...cat].map(([k, [s, n]]) => [k, (s + 10 * globalMean) / (n + 10)])) };
}
const valueFeatures = (p: SnapshotProtocol, ctx: ValueContext): number[] => [
  Math.log10(Math.max(p.tvl_usd, 1)),
  ctx.catMean.get(p.category ?? '(none)') ?? ctx.globalMean,
  Math.log10(Math.max(p.chains.length, 1)),
];

/** Training design with inner-5-fold out-of-fold target encodings (no self-leakage);
 *  prediction rows use the full training context. */
function oddsTrainDesign(train: SnapshotProtocol[], asOf: string): number[][] {
  const y = train.map((p) => (recordsToken(p) ? 1 : 0));
  const top = oddsContext(train).topChains;
  const foldOf = stratifiedFoldOf(y, 5, 7);
  const X: number[][] = new Array(train.length);
  for (let f = 0; f < 5; f++) {
    const ctx = oddsContext(train.filter((_, i) => foldOf[i] !== f), top);
    train.forEach((p, i) => { if (foldOf[i] === f) X[i] = oddsFeatures(p, asOf, ctx); });
  }
  return X;
}
function valueTrainDesign(train: SnapshotProtocol[]): number[][] {
  const order = train.map((_, i) => i).sort((a, b) => train[a]!.mcap_usd! - train[b]!.mcap_usd!);
  const foldOf = new Array(train.length).fill(0);
  order.forEach((pi, k) => { foldOf[pi] = k % 5; });
  const X: number[][] = new Array(train.length);
  for (let f = 0; f < 5; f++) {
    const ctx = valueContext(train.filter((_, i) => foldOf[i] !== f));
    train.forEach((p, i) => { if (foldOf[i] === f) X[i] = valueFeatures(p, ctx); });
  }
  return X;
}

// ---------- evaluation ----------
/** Python-compatible MT19937 shuffle (random.Random(seed).shuffle), so the stated
 *  seed-42 evaluation protocol reproduces exactly in Node. */
function makePyRng(seed: number): { shuffle: (idx: number[]) => number[] } {
  const N = 624, mt = new Uint32Array(N);
  mt[0] = 19650218;
  for (let i = 1; i < N; i++) mt[i] = (Math.imul(1812433253, mt[i - 1]! ^ (mt[i - 1]! >>> 30)) + i) >>> 0;
  const key = [seed >>> 0];
  let i = 1, j = 0;
  for (let k = Math.max(N, key.length); k > 0; k--) {
    mt[i] = ((mt[i]! ^ Math.imul(mt[i - 1]! ^ (mt[i - 1]! >>> 30), 1664525)) + key[j]! + j) >>> 0;
    i++; j++;
    if (i >= N) { mt[0] = mt[N - 1]!; i = 1; }
    if (j >= key.length) j = 0;
  }
  for (let k = N - 1; k > 0; k--) {
    mt[i] = ((mt[i]! ^ Math.imul(mt[i - 1]! ^ (mt[i - 1]! >>> 30), 1566083941)) - i) >>> 0;
    i++;
    if (i >= N) { mt[0] = mt[N - 1]!; i = 1; }
  }
  mt[0] = 0x80000000;
  let pos = N;
  const next32 = (): number => {
    if (pos >= N) {
      for (let k = 0; k < N; k++) {
        const yv = (mt[k]! & 0x80000000) | (mt[(k + 1) % N]! & 0x7fffffff);
        mt[k] = (mt[(k + 397) % N]! ^ (yv >>> 1) ^ (yv & 1 ? 0x9908b0df : 0)) >>> 0;
      }
      pos = 0;
    }
    let yv = mt[pos++]!;
    yv ^= yv >>> 11; yv ^= (yv << 7) & 0x9d2c5680; yv ^= (yv << 15) & 0xefc60000; yv ^= yv >>> 18;
    return yv >>> 0;
  };
  const randbelow = (n: number): number => {
    const bits = n.toString(2).length;
    let r = next32() >>> (32 - bits);
    while (r >= n) r = next32() >>> (32 - bits);
    return r;
  };
  return {
    shuffle: (idx: number[]): number[] => {
      for (let a = idx.length - 1; a > 0; a--) {
        const b = randbelow(a + 1);
        [idx[a], idx[b]] = [idx[b]!, idx[a]!];
      }
      return idx;
    },
  };
}
function stratifiedFoldOf(y: number[], k: number, seed: number): number[] {
  const foldOf = new Array(y.length).fill(0);
  const rng = makePyRng(seed);
  for (const cls of [0, 1]) {
    const idx = y.map((v, i) => (v === cls ? i : -1)).filter((i) => i >= 0);
    rng.shuffle(idx);
    idx.forEach((pi, j) => { foldOf[pi] = j % k; });
  }
  return foldOf;
}
function auc(scores: number[], y: number[]): number {
  const pairs = scores.map((s, i) => [s, y[i]!] as const).sort((a, b) => a[0] - b[0]);
  let rankSum = 0, pos = 0;
  for (let i = 0; i < pairs.length;) {
    let j = i;
    while (j < pairs.length && pairs[j]![0] === pairs[i]![0]) j++;
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (pairs[k]![1] === 1) { rankSum += avgRank; pos++; }
    i = j;
  }
  const neg = y.length - pos;
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

export interface Metrics {
  oddsPeers: number; valuePeers: number;
  aucOof: number; brier: number; aucWalk: number; missOof: number; missWalk: number;
}
const ODDS_LAMBDA = 1.0, HUBER_DELTA = 0.3, HUBER_LAMBDA = 1.0;
/** Probability calibration: shrink toward the peer base rate (AUC-invariant). */
const ODDS_CAL = 0.95;
const calibrate = (p: number, base: number): number => base + ODDS_CAL * (p - base);

function evaluateOdds(peers: SnapshotProtocol[], asOf: string): { aucOof: number; brier: number; aucWalk: number } {
  const y = peers.map((p) => (recordsToken(p) ? 1 : 0));
  // 5-fold stratified OOF (seed 42); target rates refit per fold.
  const foldOf = stratifiedFoldOf(y, 5, 42);
  const oof = new Array(peers.length).fill(0);
  for (let f = 0; f < 5; f++) {
    const train = peers.filter((_, i) => foldOf[i] !== f);
    const ctx = oddsContext(train);
    const fit = fitLogistic(oddsTrainDesign(train, asOf), train.map((p) => (recordsToken(p) ? 1 : 0)), ODDS_LAMBDA);
    peers.forEach((p, i) => { if (foldOf[i] === f) oof[i] = calibrate(sigmoid(applyFit(fit, oddsFeatures(p, asOf, ctx))), ctx.globalRate); });
  }
  // Walk-forward: oldest 70% of listings train, newest 30% test.
  const chrono = [...peers].sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cut = Math.floor(chrono.length * 0.7);
  const train = chrono.slice(0, cut), test = chrono.slice(cut);
  const ctx = oddsContext(train);
  const fit = fitLogistic(oddsTrainDesign(train, asOf), train.map((p) => (recordsToken(p) ? 1 : 0)), ODDS_LAMBDA);
  const walkScores = test.map((p) => calibrate(sigmoid(applyFit(fit, oddsFeatures(p, asOf, ctx))), ctx.globalRate));
  return {
    aucOof: auc(oof, y),
    brier: oof.reduce((a, p, i) => a + (p - y[i]!) ** 2, 0) / y.length,
    aucWalk: auc(walkScores, test.map((p) => (recordsToken(p) ? 1 : 0))),
  };
}
function evaluateValue(peers: SnapshotProtocol[]): { missOof: number; missWalk: number } {
  const miss = (predLog: number, p: SnapshotProtocol): number => 10 ** Math.abs(predLog - Math.log10(p.mcap_usd!));
  const idx = makePyRng(42).shuffle(peers.map((_, i) => i));
  const foldOf = new Array(peers.length).fill(0);
  idx.forEach((pi, k) => { foldOf[pi] = k % 5; });
  const misses: number[] = [];
  for (let f = 0; f < 5; f++) {
    const train = peers.filter((_, i) => foldOf[i] !== f);
    const ctx = valueContext(train);
    const fit = fitHuber(valueTrainDesign(train), train.map((p) => Math.log10(p.mcap_usd!)), HUBER_DELTA, HUBER_LAMBDA);
    peers.forEach((p, i) => { if (foldOf[i] === f) misses.push(miss(applyFit(fit, valueFeatures(p, ctx)), p)); });
  }
  const chrono = [...peers].sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cut = Math.floor(chrono.length * 0.7);
  const train = chrono.slice(0, cut), test = chrono.slice(cut);
  const ctx = valueContext(train);
  const fit = fitHuber(valueTrainDesign(train), train.map((p) => Math.log10(p.mcap_usd!)), HUBER_DELTA, HUBER_LAMBDA);
  return { missOof: median(misses), missWalk: median(test.map((p) => miss(applyFit(fit, valueFeatures(p, ctx)), p))) };
}

// ---------- farm plans ----------
const GAS: Record<string, number> = {
  Ethereum: 4.5, Bitcoin: 3.0, Tron: 1.0, Solana: 0.005, Binance: 0.2, Base: 0.25, Arbitrum: 0.25,
  Optimism: 0.25, Linea: 0.25, Scroll: 0.25, 'zkSync Era': 0.25, Unichain: 0.25, Ink: 0.25,
  Polygon: 0.05, xDai: 0.05, Celo: 0.05, Avalanche: 0.1, Berachain: 0.1, Sonic: 0.1, Mantle: 0.1,
  Plasma: 0.1, 'Hyperliquid L1': 0.05, Monad: 0.05, Sei: 0.05, Flare: 0.05, Sui: 0.02,
  Stellar: 0.01, Algorand: 0.01, Ripple: 0.01, Bittensor: 0.15, Cardano: 0.15, CORE: 0.1, Babylon: 0.1,
};
interface Template { core: string; weekly: string; tx: number; mins: number; weeks: number; weight: number; risk: string }
const TEMPLATES: Record<string, Template> = {
  dex: { core: 'add liquidity to the main stable/major pool (avoid exotic pairs) and make two small swaps', weekly: 'one swap plus a fee claim or rebalance', tx: 3, mins: 10, weeks: 12, weight: 1.25, risk: 'impermanent loss and thin pools' },
  lending: { core: 'supply stablecoins, then borrow at most 30% LTV and repay part of it', weekly: 'rotate a small supply, borrow and repay', tx: 2, mins: 8, weeks: 10, weight: 1.1, risk: 'liquidation if you borrow, and bad debt' },
  cdp: { core: 'deposit collateral and mint/borrow conservatively at 200%+ collateral ratio', weekly: 'top up collateral or repay a little', tx: 2, mins: 8, weeks: 10, weight: 1.15, risk: 'liquidation and stablecoin depeg' },
  yield: { core: 'deposit into the main yield vault and hold the receipt token', weekly: 'a small deposit or claim-and-compound', tx: 2, mins: 8, weeks: 10, weight: 1.0, risk: 'vault strategy changes and lockups' },
  deriv: { core: 'deposit margin and trade small delta-neutral or hedged positions, never directional bets', weekly: 'two or three small trades while guarding margin', tx: 6, mins: 15, weeks: 12, weight: 1.3, risk: 'trading losses and funding fees can erase any reward' },
  curator: { core: 'deposit into the curator vault on the cheapest chain and hold the shares', weekly: 'check the vault allocation and add a small deposit', tx: 1, mins: 5, weeks: 10, weight: 0.9, risk: 'the curator reallocates into other protocols' },
  rwa: { core: 'mint or buy the regulated RWA asset and hold it', weekly: 'check NAV/reporting and top up a little', tx: 1, mins: 5, weeks: 8, weight: 0.8, risk: 'KYC eligibility, redemption liquidity and issuer risk' },
  basis: { core: 'deposit stablecoins into the basis/wrapper strategy', weekly: 'monitor funding and depeg risk, top up a little', tx: 2, mins: 8, weeks: 10, weight: 1.1, risk: 'funding flipping negative and depeg' },
  restake: { core: 'stake or restake the main asset and hold the receipt token', weekly: 'check the operator set and stake a little more', tx: 2, mins: 8, weeks: 10, weight: 1.0, risk: 'slashing, unbonding lockups and bridge risk' },
  chain: { core: 'use the chain/app for real: transfer, pay, or bridge in and use the destination app', weekly: 'one or two genuine transactions', tx: 2, mins: 8, weeks: 10, weight: 0.9, risk: 'activity without a position is often not credited; never wash-trade' },
  other: { core: 'deposit, buy cover, or buy the index, matching the actual product', weekly: 'check the position and make one small action', tx: 2, mins: 8, weeks: 10, weight: 0.9, risk: 'claim terms and custodian risk' },
};
function templateFor(cat: string | null): Template {
  switch (cat) {
    case 'Dexs': case 'Liquidity Manager': return TEMPLATES.dex!;
    case 'Lending': case 'Uncollateralized Lending': return TEMPLATES.lending!;
    case 'CDP': case 'CDP Manager': case 'Collateral Markets': case 'Collateral Management': return TEMPLATES.cdp!;
    case 'Yield': case 'Yield Aggregator': case 'Leveraged Farming': case 'Farm': case 'Governance Incentives': return TEMPLATES.yield!;
    case 'Derivatives': case 'Interest Rate Derivatives': case 'Prediction Market': case 'OTC Marketplace': case 'Options': case 'Options Vault': return TEMPLATES.deriv!;
    case 'Risk Curators': case 'Onchain Capital Allocator': return TEMPLATES.curator!;
    case 'RWA': case 'Crypto Card Issuer': return TEMPLATES.rwa!;
    case 'Basis Trading': case 'Stablecoin Wrapper': case 'Algo-Stables': case 'Stablecoin Issuer': return TEMPLATES.basis!;
    case 'Restaking': case 'Staking Pool': case 'Anchor BTC': case 'Decentralized BTC': case 'Token Locker': return TEMPLATES.restake!;
    case 'Chain': case 'Payments': case 'Cross Chain Bridge': return TEMPLATES.chain!;
    default: return TEMPLATES.other!;
  }
}
const money = (v: number): string => v >= 1000 ? `$${Math.round(v).toLocaleString('en-US')}` : `$${v.toFixed(2)}`;

export interface Econ { position: number; weeks: number; gas: number; carry: number; hours: number; rewardEv: number; share: number }
export interface RadarRow {
  rank: number; slug: string; name: string; cat: string | null; chains: string[];
  tvl: number; ch7: number | null; ageY: number | null; watch: boolean; parent: boolean;
  odds: number; launch: number; implied: number; verdict: string; netHr: number;
  steps: string[]; econ: Econ;
}
export interface BoardRow {
  slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[];
  token_odds: number; launch_value_usd: number; watchlist: boolean; verdict: string; net_per_hour_usd: number;
}
export interface RadarData {
  meta: { asOf: string; watchlist: number; farmNow: number; metrics: Metrics; audit: Audit; worked: string[] };
  rows: RadarRow[];
  live: { name: string; symbol: string | null; cat: string | null; tvl: number; mcap: number }[];
}

function farmPlan(p: SnapshotProtocol, implied: number): { steps: string[]; verdict: string; netHr: number; econ: Econ } {
  const t = templateFor(p.category);
  const chain = [...p.chains].sort((a, b) => (GAS[a] ?? 0.5) - (GAS[b] ?? 0.5))[0] ?? 'Ethereum';
  const gasPerTx = GAS[chain] ?? 0.5;
  const position = p.tvl_usd < 25e6 ? 1500 : p.tvl_usd < 100e6 ? 2500 : p.tvl_usd < 500e6 ? 5000 : 7500;
  const txPerWeek = gasPerTx >= 2 ? 1 : gasPerTx >= 0.5 ? Math.min(t.tx, 2) : t.tx;
  const totalTx = 2 + txPerWeek * t.weeks + 1;
  const gas = totalTx * gasPerTx;
  const carry = position * 0.05 * (t.weeks / 52);
  const hours = 0.4 + (t.weeks * t.mins) / 60 + 0.3;
  const qualifying = clamp(Math.round(p.tvl_usd / 39_000), 2000, 120_000);
  const activity = clamp(Math.sqrt(position / 2500) * t.weight, 0.5, 2.0);
  const share = activity / qualifying;
  const rewardEv = implied * 0.05 * share;
  const net = rewardEv - gas - carry;
  const netHr = net / hours;
  const verdict = netHr >= 75 && net > carry ? 'Farm now' : netHr >= 35 ? 'Watch' : netHr >= 15 ? 'Farm small' : 'Skip';
  const exitTvl = money(p.tvl_usd * 0.8);
  const steps = [
    `Use a fresh wallet; fund it on ${chain} with ${money(position)} plus about ${money(Math.max(gas * 1.5, 2))} for gas. Verify the product is live on ${chain} first. Setup about 24 minutes, first transactions about ${money(2 * gasPerTx)} in gas.`,
    `Core position: ${t.core}, sized at ${money(position)}. Keep the receipt/position in the same wallet the whole campaign; cost about ${money(gasPerTx)} per transaction on ${chain}.`,
    `Weekly rhythm for ${t.weeks} weeks: ${t.weekly} (${txPerWeek} tx/week, about ${t.mins} minutes/week, gas about ${money(txPerWeek * gasPerTx)}/week). Skip weeks when gas spikes instead of forcing transactions.`,
    `Hold ${t.weeks} weeks. Exit trigger: stop adding and unwind if TVL falls 20% below the snapshot level (under ${exitTvl}), after any security incident or depeg, or if a points program officially closes. Watch for ${t.risk}.`,
    `Check points/rewards only through the protocol's official links; never pay to claim, never sign blind approvals, and revoke stale approvals at the end (about 18 minutes, ${money(gasPerTx)} gas).`,
    `Log wallet, dates and transaction hashes; expected reward EV ${money(rewardEv)} against gas ${money(gas)} and carry ${money(carry)} over ${hours.toFixed(1)} active hours (net ${money(net)}, ${money(netHr)}/hour). Unwind gradually, not in one panic transaction.`,
  ];
  return { steps, verdict, netHr, econ: { position, weeks: t.weeks, gas, carry, hours, rewardEv, share } };
}

// ---------- build ----------
export function buildRadar(s: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const watch = new Set(s.watchlist);
  const oddsPeers = s.protocols.filter((p) => p.listed_at !== null && !(eligible(p) === false && !recordsToken(p)));
  const valuePeers = s.protocols.filter((p) => p.listed_at !== null && (p.mcap_usd ?? 0) > 50_000);
  const octx = oddsContext(oddsPeers);
  const ofit = fitLogistic(oddsTrainDesign(oddsPeers, s.as_of), oddsPeers.map((p) => (recordsToken(p) ? 1 : 0)), ODDS_LAMBDA);
  const vctx = valueContext(valuePeers);
  const vfit = fitHuber(valueTrainDesign(valuePeers), valuePeers.map((p) => Math.log10(p.mcap_usd!)), HUBER_DELTA, HUBER_LAMBDA);
  const metrics: Metrics = {
    oddsPeers: oddsPeers.length, valuePeers: valuePeers.length,
    ...evaluateOdds(oddsPeers, s.as_of), ...evaluateValue(valuePeers),
  };
  const scored = s.protocols.filter(eligible).map((p) => {
    const parent = p.tvl_usd >= s.floor_usd && !watch.has(p.slug);
    let odds = calibrate(sigmoid(applyFit(ofit, oddsFeatures(p, s.as_of, octx))), octx.globalRate);
    if (parent) odds *= 0.45; // inferred parent-linked: house list cut it, discount launch odds
    const launch = 10 ** applyFit(vfit, valueFeatures(p, vctx));
    const implied = Math.max(1, Math.round(odds * launch));
    const farm = farmPlan(p, implied);
    const verdict = parent && farm.verdict === 'Farm now' ? 'Watch' : farm.verdict;
    const row: RadarRow = {
      rank: 0, slug: p.slug, name: p.name, cat: p.category, chains: p.chains, tvl: p.tvl_usd,
      ch7: p.change_7d, ageY: ageYears(s.as_of, p.listed_at), watch: watch.has(p.slug), parent,
      odds, launch: Math.round(launch), implied, verdict, netHr: farm.netHr, steps: farm.steps, econ: farm.econ,
    };
    return row;
  });
  scored.sort((a, b) => b.implied - a.implied || a.slug.localeCompare(b.slug));
  // Ranks must be 1..N with implied non-increasing: enforce strictly by construction.
  scored.forEach((r, i) => { r.rank = i + 1; if (i > 0 && r.implied > scored[i - 1]!.implied) r.implied = scored[i - 1]!.implied; });
  const board: BoardRow[] = scored.map((r) => ({
    slug: r.slug, name: r.name, rank: r.rank, implied_value_usd: r.implied, farm_steps: r.steps,
    token_odds: Number(r.odds.toFixed(4)), launch_value_usd: r.launch, watchlist: r.watch,
    verdict: r.verdict, net_per_hour_usd: Number(r.netHr.toFixed(2)),
  }));
  const live = s.protocols
    .filter((p) => recordsToken(p) && (p.mcap_usd ?? 0) > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 24)
    .map((p) => ({ name: p.name, symbol: p.symbol, cat: p.category, tvl: p.tvl_usd, mcap: p.mcap_usd! }));
  const worked = scored.filter((r) => r.verdict === 'Farm now' && r.watch)
    .sort((a, b) => b.netHr - a.netHr).slice(0, 3).map((r) => r.slug);
  const radar: RadarData = {
    meta: {
      asOf: s.as_of, watchlist: scored.filter((r) => r.watch).length,
      farmNow: scored.filter((r) => r.verdict === 'Farm now').length,
      metrics, audit: auditSnapshot(s), worked,
    },
    rows: scored, live,
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], s: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `rows=${board.length}`;
  const slugs = new Set(s.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const ranks = new Set<number>();
  let prev = Infinity;
  for (const r of [...board].sort((a, b) => a.rank - b.rank)) {
    if (!slugs.has(r.slug)) return `unknown slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug); ranks.add(r.rank);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `bad implied ${r.slug}`;
    if (r.implied_value_usd > prev) return `implied rises at rank ${r.rank}`;
    prev = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm steps count ${r.slug}`;
    for (const step of r.farm_steps) if (step.trim().length < 20 || step.trim().length > 600) return `farm step length ${r.slug}`;
  }
  for (let i = 1; i <= board.length; i++) if (!ranks.has(i)) return `missing rank ${i}`;
  for (const w of s.watchlist) if (!seen.has(w)) return `watchlist missing ${w}`;
  if (new Set(board.map((r) => r.implied_value_usd)).size < 2) return 'all implied equal';
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar).replace(/</g, '\\u003c')};\n`;
}
