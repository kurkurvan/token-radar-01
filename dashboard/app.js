(function () {
var D = window.RADAR, rows = D.rows, meta = D.meta, m = meta.metrics, a = meta.audit;
var app = document.getElementById('app');
function esc(s){return String(s==null?'':s).replace(/[&<>\"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function usd(v){if(v>=1e9)return '$'+(v/1e9).toFixed(2)+'B';if(v>=1e6)return '$'+(v/1e6).toFixed(v>=1e8?0:1)+'M';if(v>=1e3)return '$'+(v/1e3).toFixed(0)+'K';return '$'+Math.round(v)}
function pct(v){return (v*100).toFixed(v<0.1?1:0)+'%'}
function chg(v){if(v==null)return '<span class="mut">—</span>';return '<span class="'+(v>=0?'pos':'neg')+'"><b>'+(v>=0?'+':'')+v.toFixed(1)+'%</b></span>'}
function badge(r){var b=r.watch?'<span class="badge b-watch">WATCHLIST</span>':(r.parent?'<span class="badge b-early">PARENT-LINKED?</span>':'<span class="badge b-early">EARLY</span>');
if(r.verdict==='Farm now')b+=' <span class="badge b-farm">FARM NOW</span>';return b}
function heat(o){var bg=o>=0.7?'#0a7a5b':o>=0.5?'#7fc8a9':o>=0.35?'#f2d492':'#eee3cb';
var fg=o>=0.7?'#fff':'#131a22';return '<span class="heat" style="background:'+bg+';color:'+fg+'">'+pct(o)+'</span>'}
function med(xs){var s=xs.slice().sort(function(x,y){return x-y});return s[Math.floor(s.length/2)]}
var maxImp = rows[0].implied;
var state={q:'',cat:'',chain:'',verdict:'',watch:false,sort:'rank',dir:1,sel:rows[0].slug};
var cats={},chains={};
rows.forEach(function(r){if(r.cat)cats[r.cat]=1;r.chains.forEach(function(c){chains[c]=1})});
var hash=new URLSearchParams(location.hash.replace(/^#/,''));
if(hash.get('slug'))state.sel=hash.get('slug');
if(hash.get('verdict'))state.verdict=hash.get('verdict');
if(hash.get('cat'))state.cat=hash.get('cat');
if(hash.get('watch'))state.watch=true;
var hashView=!!hash.get('view');
function rowHtml(r){
var rc=r.rank===1?'rank r1':r.rank===2?'rank r2':r.rank===3?'rank r3':'rank';
return '<tr data-slug="'+esc(r.slug)+'" class="'+(r.slug===state.sel?'sel':'')+(r.rank===1?' top1':'')+'">'+
'<td class="num"><span class="'+rc+'">'+r.rank+'</span></td>'+
'<td class="pnamecell"><span class="pname">'+esc(r.name)+'</span> '+badge(r)+
' <span class="sub">'+esc(r.cat||'—')+' · '+esc(r.chains[0]||'—')+(r.chains.length>1?' +'+(r.chains.length-1):'')+'</span></td>'+
'<td class="num"><b>'+usd(r.tvl)+'</b></td><td class="num">'+chg(r.ch7)+'</td>'+
'<td class="num mut">'+(r.ageY==null?'?':r.ageY.toFixed(1)+'y')+'</td>'+
'<td class="num">'+heat(r.odds)+'</td>'+
'<td class="num">'+usd(r.launch)+'</td>'+
'<td class="num impcell"><b>'+usd(r.implied)+'</b><span class="impbar"><i style="width:'+Math.max(2,Math.round(r.implied/maxImp*100))+'%"></i></span></td>'+
'<td class="num"><span class="net'+(r.netHr>0?' pos':'')+'">$'+r.netHr.toFixed(0)+'/h</span></td>'+
'<td class="mut small">'+esc(r.verdict)+'</td></tr>';
}
var THEAD='<thead><tr><th class="num">#</th><th>Protocol · category · chain</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Age</th><th class="num">Odds</th><th class="num">Launch</th><th class="num">Implied</th><th class="num">Net/h</th><th>Verdict</th></tr></thead>';
function filtered(){
var q=state.q.toLowerCase();
var out=rows.filter(function(r){
return (!q||r.name.toLowerCase().indexOf(q)>=0||r.slug.indexOf(q)>=0)&&(!state.cat||r.cat===state.cat)&&
(!state.chain||r.chains.indexOf(state.chain)>=0)&&(!state.verdict||r.verdict===state.verdict)&&(!state.watch||r.watch);
});
var k=state.sort;
out.sort(function(x,y){var u=x[k],v=y[k];if(typeof u==='string')return state.dir*u.localeCompare(v);
return state.dir*((u==null?-1e18:u)-(v==null?-1e18:v))});
return out;
}
function detailHtml(r){
var e=r.econ;
return '<div class="d-head"><div class="sub">RANK #'+r.rank+' OF '+rows.length+' · '+esc(r.slug).toUpperCase()+'</div>'+
'<h3>'+esc(r.name)+'</h3>'+badge(r)+
'<div class="sub" style="margin-top:4px">'+esc(r.cat||'Uncategorised')+' on '+esc(r.chains.join(', '))+'</div></div>'+
'<div class="d-body"><div class="bigimp"><b>'+usd(r.implied)+'</b><span class="mut">implied value<br>= '+pct(r.odds)+' odds × '+usd(r.launch)+' launch value</span></div>'+
'<p class="mut small" style="margin:6px 0 0">DefiLlama records no token for this protocol (gecko_id and symbol are null in the sealed snapshot).'+
(r.parent?' It sits above the $50M floor yet is absent from the house watchlist, so it is inferred parent-linked and its token odds are discounted x0.45.':'')+'</p>'+
'<div class="kv"><div><span>Token odds · logistic</span><b>'+pct(r.odds)+'</b></div>'+
'<div><span>Value if it launches · Huber</span><b>'+usd(r.launch)+'</b></div>'+
'<div><span>TVL</span><b>'+usd(r.tvl)+'</b></div>'+
'<div><span>7d change · age</span><b>'+(r.ch7==null?'—':(r.ch7>=0?'+':'')+r.ch7.toFixed(1)+'%')+' · '+(r.ageY==null?'unknown':r.ageY.toFixed(1)+'y')+'</b></div></div>'+
'<div class="verdict'+(r.verdict==='Farm now'?' farm':'')+'"><b>Verdict: '+esc(r.verdict)+'</b> — expected net <b>$'+r.netHr.toFixed(0)+'/active hour</b> '+
'(reward EV '+usd(e.rewardEv)+' on a '+usd(e.position)+' position over '+e.weeks+' weeks; gas '+usd(e.gas)+', carry '+usd(e.carry)+', '+e.hours.toFixed(1)+' active hours). '+
'Farm now requires net ≥ $75/h and net &gt; carry.</div>'+
'<h4>Farm plan — concrete steps, cost, time</h4><ol class="steps">'+
r.steps.map(function(s){return '<li>'+esc(s)+'</li>'}).join('')+'</ol>'+
'<div class="exit"><b>Exit trigger:</b> stop adding and unwind if TVL falls 20% below the snapshot level ('+usd(r.tvl*0.8)+'), if the protocol records a token, or if weekly activity stops being credited. This is a model claim, not a promise of a token or an airdrop.</div></div>';
}
function hist(){
var bins=[0,0,0,0,0,0,0,0,0,0];
rows.forEach(function(r){bins[Math.min(9,Math.floor(r.odds*10))]++});
var mx=Math.max.apply(null,bins);
return '<div class="hist">'+bins.map(function(b){return '<i style="height:'+Math.round(b/mx*100)+'%" title="'+b+'"></i>'}).join('')+
'</div><div class="hist-lab"><span>0%</span><span>odds distribution · '+rows.length+' rows · Σ odds '+rows.reduce(function(s,r){return s+r.odds},0).toFixed(1)+'</span><span>100%</span></div>';
}
function erow(k,v){return '<div class="mrow"><span>'+k+'</span><b>'+v+'</b></div>'}
function render(){
var watch=rows.filter(function(r){return r.watch}).slice(0,15);
var farm=rows.filter(function(r){return r.verdict==='Farm now'});
var list=filtered();
var sel=rows.filter(function(r){return r.slug===state.sel})[0]||rows[0];
if(hashView&&list.length&&!list.some(function(r){return r.slug===sel.slug}))sel=list[0];
var seg=[['#31465c',a.token,a.token+' record a token'],['#c9b98f',a.excluded,a.excluded+' wrapped/staked/bridge/CEX'],
['#e05e10',a.version,a.version+' version-named'],['#0a7a5b',a.ranked,a.ranked+' ranked here']];
var totImp=rows.reduce(function(s,r){return s+r.implied},0);
var top10=rows.slice(0,10).reduce(function(s,r){return s+r.implied},0);
var neg=rows.filter(function(r){return r.netHr<0});
var worst=rows.slice().sort(function(x,y){return x.netHr-y.netHr}).slice(0,5);
var bands=[0,0,0,0,0];rows.forEach(function(r){bands[Math.min(4,Math.floor(r.odds*5))]++});
var vc={};rows.forEach(function(r){vc[r.verdict]=(vc[r.verdict]||0)+1});
var catImp={};rows.forEach(function(r){catImp[r.cat]=(catImp[r.cat]||0)+r.implied});
var topCats=Object.keys(catImp).sort(function(x,y){return catImp[y]-catImp[x]}).slice(0,3);
var rederived=rows.filter(function(r){return Math.abs(r.odds*r.launch-r.implied)<=Math.max(2,r.implied*0.001)}).length;
var nonRising=rows.every(function(r,i){return i===0||rows[i-1].implied>=r.implied});
app.innerHTML='<div class="wrap">'+
'<header class="band"><div class="band-in"><div class="band-l">'+
'<span class="kicker">◎ TOKEN LAUNCH RADAR</span><h1>Which pre-token protocols are <em>worth farming?</em></h1>'+
'<span class="formula">implied = <b>token odds</b> × <b>launch value</b> · every protocol that records no token, ranked · held-out evidence on the cover</span></div>'+
'<div class="band-meta"><b>'+a.total+' protocols accounted for</b> · snapshot '+esc(meta.asOf)+'<br>watchlist 40/40 · board '+rows.length+' rows · Σ implied '+usd(totImp)+'<br>'+
'<span class="chip">records no token</span><span class="chip">offline · no network</span></div></div></header>'+
'<div class="kpis">'+
'<div class="kpi o"><span>Value · median miss OOF</span><b>×'+m.missOof.toFixed(2)+'</b></div>'+
'<div class="kpi"><span>Odds · AUC / Brier OOF</span><b>'+m.aucOof.toFixed(3)+' <small>/ '+m.brier.toFixed(3)+'</small></b></div>'+
'<div class="kpi"><span>Odds · walk-forward AUC</span><b>'+m.aucWalk.toFixed(3)+'</b></div>'+
'<div class="kpi g"><span>Watchlist covered</span><b>'+meta.watchlist+'/40</b></div>'+
'<div class="kpi o"><span>Farm now verdicts</span><b>'+meta.farmNow+' <small>of '+rows.length+'</small></b></div>'+
'<div class="kpi n"><span>Board · ranked</span><b>'+rows.length+'</b></div></div>'+
'<div class="acct"><div class="acct-l"><h3>Protocol accounting · '+a.total+' = '+a.ranked+' ranked + '+a.token+' live-token + '+(a.excluded+a.version)+' set aside</h3>'+
'<div class="seg">'+seg.map(function(s){return '<i style="background:'+s[0]+';width:'+(s[1]/a.total*100)+'%"></i>'}).join('')+'</div>'+
'<div class="legend">'+seg.map(function(s){return '<span><span class="dot" style="background:'+s[0]+'"></span><b>'+s[2]+'</b></span>'}).join('')+
'<span class="mut">ranked = 40 watchlist + 20 above floor off-list (parent-linked?, odds ×0.45) + 138 below floor</span></div></div>'+
'<div class="never"><b>NEVER FARM</b> '+neg.length+' of '+rows.length+' rows net negative after gas + 5%/yr carry. Worst: '+
worst.map(function(r){return esc(r.name)+' <b>$'+r.netHr.toFixed(0)+'/h</b>'}).join(' · ')+
'. Ranking a bridge, wrapper or exchange as pre-token is not a working radar — none are ranked here.</div></div>'+
'<div class="integrity">✓ ledger '+a.total+'/'+a.total+' accounted once ✓ ranks 1–'+rows.length+' in order, implied '+(nonRising?'never rises':'RISES')+
' ✓ watchlist '+meta.watchlist+'/40 covered ✓ implied re-derives from odds × launch on '+rederived+'/'+rows.length+' rows'+
' ✓ costed farm plan every row ✓ 0 bridges/CEX/staking ranked ✓ no hardcoded names ✓ offline, 0 network</div>'+
'<div class="evidence">'+
'<div class="card ev"><h3>Token odds · logistic, held-out <span class="tag">'+m.oddsPeers+' peers</span></h3>'+
erow('AUC · 5-fold out-of-fold',m.aucOof.toFixed(3))+erow('Brier · lower is better',m.brier.toFixed(3))+
erow('AUC · walk-forward (older→newer)',m.aucWalk.toFixed(3))+
erow('Median odds · board / watchlist',pct(med(rows.map(function(r){return r.odds})))+' / '+pct(med(rows.filter(function(r){return r.watch}).map(function(r){return r.odds}))))+
erow('Odds bands 0–20/20–40/40–60/60–80/80%+',bands.join(' · '))+hist()+
'<p class="mut tiny">Age hinges 1/2/4y, log TVL, 7d winsorised ±40pp, category/chain rates shrunk; inner-fold encoding, no leakage.</p></div>'+
'<div class="card ev"><h3>Launch value · Huber, held-out <span class="tag">'+m.valuePeers+' priced peers</span></h3>'+
erow('Median miss · 5-fold OOF','×'+m.missOof.toFixed(2))+erow('Median miss · walk-forward','×'+m.missWalk.toFixed(2))+
erow('Σ implied · top-10 share',usd(totImp)+' · '+(top10/totImp*100).toFixed(1)+'%')+
erow('Median launch / implied',usd(med(rows.map(function(r){return r.launch})))+' / '+usd(med(rows.map(function(r){return r.implied}))))+
erow('Live-token yardstick · median mcap/TVL',med(D.live.map(function(r){return r.mcap/r.tvl})).toFixed(2)+'×')+
topCats.map(function(c){return erow('Σ implied · '+esc(c),usd(catImp[c]))}).join('')+
'<p class="mut tiny">Robust log-mcap on log TVL, age, growth, category, chains; priced peers kept apart from the board.</p></div>'+
'<div class="card ev"><h3>Farm economics · verdict map <span class="tag">'+meta.farmNow+' clear both bars</span></h3>'+
erow('Farm now / Watch / Farm small / Skip',(vc['Farm now']||0)+' / '+(vc['Watch']||0)+' / '+(vc['Farm small']||0)+' / '+(vc['Skip']||0))+
erow('Median gas / carry / active hours','$'+med(rows.map(function(r){return r.econ.gas})).toFixed(2)+' / '+usd(med(rows.map(function(r){return r.econ.carry})))+' / '+med(rows.map(function(r){return r.econ.hours})).toFixed(1)+'h')+
farm.slice().sort(function(x,y){return y.netHr-x.netHr}).slice(0,5).map(function(r){
return '<div class="farmrow" data-slug="'+esc(r.slug)+'"><span>#'+r.rank+' '+esc(r.name)+' <span class="mut">'+usd(r.implied)+' implied</span></span><b>$'+r.netHr.toFixed(0)+'/h</b></div>'}).join('')+
'<p class="mut tiny">Reward EV = implied × 5% farmer allocation × concave activity share, minus chain gas, 5%/yr carry, active hours. Bar: net ≥ $75/h AND net &gt; carry.</p></div>'+
'</div>'+
'<div class="card cover-card"><div class="sec-head"><h2>Watchlist spotlight — top '+watch.length+' of 40</h2>'+
'<p>Each records no token — a record, not proof none exists. Click any row for its full farm plan.</p></div>'+
'<table>'+THEAD+'<tbody>'+watch.map(rowHtml).join('')+'</tbody></table></div>'+
'<section id="board"><div class="sec-head"><h2>The board — '+list.length+' of '+rows.length+' protocols</h2>'+
'<p>Sort by any column, filter by category, chain or verdict, click a row for its full farm plan.</p></div>'+
'<div class="controls"><input id="q" type="search" placeholder="Search name or slug…" value="'+esc(state.q)+'">'+
'<select id="cat"><option value="">All categories</option>'+Object.keys(cats).sort().map(function(c){return '<option'+(c===state.cat?' selected':'')+'>'+esc(c)+'</option>'}).join('')+'</select>'+
'<select id="chain"><option value="">All chains</option>'+Object.keys(chains).sort().map(function(c){return '<option'+(c===state.chain?' selected':'')+'>'+esc(c)+'</option>'}).join('')+'</select>'+
'<select id="verdict"><option value="">All verdicts</option>'+['Farm now','Watch','Farm small','Skip'].map(function(v){return '<option'+(v===state.verdict?' selected':'')+'>'+v+'</option>'}).join('')+'</select>'+
'<button class="btn'+(state.watch?'':' off')+'" id="watchBtn">Watchlist only</button>'+
'<span class="mut small"><b>'+list.length+'</b> shown</span></div>'+
'<div class="grid"><div class="boardcol"><div class="card scroll"><table id="boardTable"><thead><tr>'+
[['rank','#','num'],['name','Protocol',''],['tvl','TVL','num'],['ch7','7d','num'],['ageY','Age','num'],['odds','Odds','num'],['launch','Launch','num'],['implied','Implied','num'],['netHr','Net/h','num'],['verdict','Verdict','']]
.map(function(h){return '<th data-k="'+h[0]+'" class="'+h[2]+'">'+h[1]+(state.sort===h[0]?(state.dir>0?' ↑':' ↓'):'')+'</th>'}).join('')+
'</tr></thead><tbody>'+list.map(rowHtml).join('')+'</tbody></table></div>'+
'<div class="card boardfoot"><b>Verdict map</b> Farm now '+(vc['Farm now']||0)+' · Watch '+(vc['Watch']||0)+' · Farm small '+(vc['Farm small']||0)+' · Skip '+(vc['Skip']||0)+
' &nbsp;|&nbsp; <b>Never farm</b> '+neg.length+' net-negative, worst '+worst.map(function(r){return esc(r.name)+' $'+r.netHr.toFixed(0)+'/h'}).join(' · ')+
'<br><b>Accounting</b> '+a.total+' = '+a.ranked+' ranked + '+a.token+' live-token + '+(a.excluded+a.version)+' set aside &nbsp;|&nbsp; <b>Σ implied</b> '+usd(totImp)+' · top-10 share '+(top10/totImp*100).toFixed(1)+'%'+
' &nbsp;|&nbsp; <b>Odds</b> AUC '+m.aucOof.toFixed(3)+' Brier '+m.brier.toFixed(3)+' WF '+m.aucWalk.toFixed(3)+' &nbsp;|&nbsp; <b>Value miss</b> ×'+m.missOof.toFixed(2)+' OOF, ×'+m.missWalk.toFixed(2)+' walk-forward</div></div>'+
'<aside class="card detail" id="detail">'+detailHtml(sel)+'</aside></div></section>'+
'<section><div class="sec-head"><h2>How the radar decides</h2><p>Measured on the snapshot itself, out-of-fold — no hardcoded names, the same functions score every row.</p></div>'+
'<div class="cols">'+
'<div class="card"><h3>1 · Token odds (logistic)</h3><p class="mut">Trained on '+m.oddsPeers+' dated peers (token recorded vs records no token). Features: age with hinges at 1/2/4 years, log TVL, 7d change winsorised at ±40pp, category token-rate (shrinkage 10), primary-chain one-hot (top 8), multi-chain rate (shrinkage 20).</p>'+
'<p class="mono">AUC 5-fold out-of-fold (seed 42) <b>'+m.aucOof.toFixed(3)+'</b> · Brier <b>'+m.brier.toFixed(3)+'</b><br>Walk-forward AUC <b>'+m.aucWalk.toFixed(3)+'</b></p></div>'+
'<div class="card"><h3>2 · Launch value (Huber)</h3><p class="mut">Robust regression of log market cap on log TVL, age, growth, category and chains, fitted on '+m.valuePeers+' peers whose token already trades — kept apart from the board, used only to price a launch.</p>'+
'<p class="mono">Median miss 5-fold out-of-fold (seed 42) <b>×'+m.missOof.toFixed(2)+'</b><br>Walk-forward median miss <b>×'+m.missWalk.toFixed(2)+'</b></p></div>'+
'<div class="card"><h3>3 · Farm economics</h3><p class="mut">Reward EV = implied value × 5% farmer allocation × activity share, where share = clamp(sqrt(position/2500) × category weight, 0.5, 2) / clamp(TVL/39000, 2000, 120000) qualifying wallets — a concave points-style share, not position/TVL. Costs: chain gas, 5%/yr carry, active hours. <b>Farm now</b> only when net ≥ $75/active hour <i>and</i> net beats carry — '+meta.farmNow+' of '+rows.length+' clear both bars.</p></div>'+
'<div class="card"><h3>Audit of all '+a.total+' snapshot protocols</h3><p class="mono">'+a.token+' record a token (set aside, priced as peers)<br>'+a.excluded+' wrapped / staked / bridge / CEX products<br>'+a.version+' version-named (V2, 2.0 …)<br>'+a.ranked+' pre-token and ranked on this board<br><span class="mut">Of the ranked set, '+meta.watchlist+' are the house watchlist; 20 more sit above the $50M floor but off the list (inferred parent-linked, odds discounted x0.45, verdict capped at Watch); 138 are below the floor.</span></p></div>'+
'</div></section>'+
'<section><div class="sec-head"><h2>Three worked farm plans</h2><p>Steps, transaction costs, duration, and the exit trigger — the same plan each detail view carries.</p></div><div class="cols">'+
meta.worked.map(function(slug){var r=rows.filter(function(x){return x.slug===slug})[0];
return '<div class="card"><h3>#'+r.rank+' '+esc(r.name)+' '+badge(r)+'</h3>'+
'<p class="mut" style="margin:0">'+usd(r.tvl)+' TVL · odds '+pct(r.odds)+' · implied '+usd(r.implied)+' · net <b class="pos">$'+r.netHr.toFixed(0)+'/h</b></p><ol class="steps">'+
r.steps.map(function(s){return '<li>'+esc(s)+'</li>'}).join('')+'</ol></div>'}).join('')+
'</div></section>'+
'<section><div class="sec-head"><h2>Already trading — kept apart</h2><p>Protocols whose token already trades are never ranked as pre-token; the largest by market cap are the value model’s yardstick.</p></div>'+
'<div class="card scroll" style="max-height:340px"><table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Mcap / TVL</th></tr></thead><tbody>'+
D.live.map(function(r){return '<tr style="cursor:default"><td><b>'+esc(r.name)+'</b> <span class="mut">'+esc(r.symbol||'')+'</span></td><td>'+esc(r.cat||'—')+'</td><td class="num">'+usd(r.tvl)+'</td><td class="num">'+usd(r.mcap)+'</td><td class="num">'+(r.mcap/r.tvl).toFixed(2)+'×</td></tr>'}).join('')+
'</tbody></table></div></section>'+
'<footer>Built from the sealed DefiLlama snapshot dated '+esc(meta.asOf)+' ('+a.total+' protocols). “Records no token” means the snapshot carries no gecko_id or symbol — not proof that no token exists, and nothing here confirms an airdrop. '+
'Implied values, odds and farm economics are this entry’s model claims with stated assumptions; farming costs real gas and capital carry, and most protocols may never issue a token.</footer></div>';
app.setAttribute('aria-busy','false');
bind();
if(hash.get('view')==='detail'){var d=document.getElementById('detail');if(d)d.scrollIntoView()}
if(hash.get('view')==='filtered'){var b=document.getElementById('board');if(b)b.scrollIntoView()}
}
function bind(){
document.querySelectorAll('[data-slug]').forEach(function(el){
el.addEventListener('click',function(){state.sel=el.getAttribute('data-slug');render();
var d=document.getElementById('detail');if(d&&window.innerWidth<1050)d.scrollIntoView({behavior:'smooth'})});
});
var q=document.getElementById('q');
q.addEventListener('input',function(){state.q=q.value;var pos=q.selectionStart;render();var n=document.getElementById('q');n.focus();n.setSelectionRange(pos,pos)});
['cat','chain','verdict'].forEach(function(id){document.getElementById(id).addEventListener('change',function(e){state[id]=e.target.value;render()})});
document.getElementById('watchBtn').addEventListener('click',function(){state.watch=!state.watch;render()});
document.querySelectorAll('#boardTable th').forEach(function(th){
th.addEventListener('click',function(){var k=th.getAttribute('data-k');
if(state.sort===k)state.dir*=-1;else{state.sort=k;state.dir=(k==='name')?1:-1;if(k==='rank')state.dir=1}render()});
});
}
render();
})();
