# Token Launch Radar

[![make.fun token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kurkurvan/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kurkurvan/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty [Build the best token launch radar](https://make.fun/bounty/token-radar-01).

A static, offline dashboard that ranks every pre-token protocol in the sealed
DefiLlama snapshot (758 protocols) by **implied value = token odds × launch value**,
with a concrete farm plan and farm economics for each of the 198 ranked rows.

## How it works

- **Audit** — all 758 protocols partition into 416 that record a token, 133
  wrapped/staked/bridge/CEX products, 11 version-named, and 198 pre-token eligible.
  The board is the whole eligible set: the 40 watchlist protocols (TVL ≥ $50M,
  records no token), 20 above-floor protocols absent from the house list (inferred
  parent-linked, odds discounted ×0.45, verdict capped at Watch), and 138 below
  the floor. "Records no token" means `gecko_id` and `symbol` are null in the
  snapshot — not proof that no token exists, and nothing here confirms an airdrop.
- **Token odds** — L2 logistic regression on 518 dated peers. Features: age with
  hinges at 1/2/4 years, log10 TVL, 7-day change winsorised at ±40pp, category
  token-rate (shrinkage 10), primary-chain one-hot (top 8), multi-chain rate
  (shrinkage 20). Target encodings are inner-5-fold out-of-fold for training rows.
  Measured: AUC 0.844 (5-fold OOF, seed 42), Brier 0.154, walk-forward AUC 0.810.
- **Launch value** — Huber regression of log10 market cap on 94 priced peers
  (log10 TVL, category mean log-mcap shrinkage 10, log10 chain count).
  Measured median miss: ×2.87 OOF, ×2.85 walk-forward.
- **Farm economics** — reward EV = implied × 5% farmer allocation × activity share,
  share = clamp(√(position/2500) × category weight, 0.5, 2) /
  clamp(TVL/39000, 2000, 120000) qualifying wallets. Costs: chain gas for every
  planned transaction plus 5%/yr gross carry. **Farm now** only when net ≥ $75 per
  active hour *and* net beats carry — 14 of 198 protocols clear both bars.
  Every plan states steps, transaction costs, duration, and an exit trigger
  (stop if TVL falls 20% below the snapshot level).

Models are fitted inside `main.ts`/`lib/model.ts` from the snapshot itself —
no hardcoded protocol names, deterministic byte-identical reruns.

## Run

Requires Node.js 22.18+.

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/`
and `out/dossier.json`. Open `out/dashboard/index.html` in a browser
(no network needed).

## License

MIT — see [LICENSE](LICENSE).
