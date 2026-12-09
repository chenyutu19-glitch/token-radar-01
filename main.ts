// Token Launch Radar — main.ts
// Node 22.18+ (runs as-is, no dependencies, no network).
// Reads data/snapshot.json (DefiLlama tokenless protocols as of 2026-12-09,
// via the DappRadar Likely Airdrops list, plus 1 row from the published
// agensi board snapshot 2026-11-20), applies the launch-candidate rules,
// prices every row against its category peer multiple, and writes:
//   board.json      — the full ranked watchlist (101 rows)
//   dossier.json    — method, sources, exclusions and caveats
//   dashboard/index.html — static page, renders with no network
//
// Usage: node main.ts            (build)
//        node main.ts --check    (validate the built outputs)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = join(ROOT, "data", "snapshot.json");
const BOARD_PATH = join(ROOT, "board.json");
const DOSSIER_PATH = join(ROOT, "dossier.json");
const DASHBOARD_PATH = join(ROOT, "dashboard", "index.html");
const SCREENSHOTS_DIR = join(ROOT, "screenshots");

interface SnapshotRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  chains_more: number;
  tvl_usd: number;
  tvl_7d_pct: number | null;
  url: string | null;
  source: string;
  notes?: string;
}

interface FarmStep {
  step: number;
  action: string;
  cost_usd: string;
  time: string;
}

interface BoardRow extends SnapshotRow {
  rank: number | null;
  status: "ranked" | "excluded";
  excluded_reason: string | null;
  peer_multiple: number;
  multiple_source: string;
  momentum_factor: number;
  implied_value_usd: number;
  confidence: "high" | "medium" | "low";
  farm_plan: FarmStep[];
  position_size_usd: number;
}

// Category peer multiples: market-cap / TVL of live tokens already trading
// in the same category. Values come from published boards, not from a fresh
// peer computation (see dossier.json for the exact source of each one).
// Fallback 0.20x is the median implied/TVL ratio of the 2026-11-17 lite board.
const MULTIPLES: Record<string, { multiple: number; source: string }> = {
  "Risk Curators": { multiple: 0.6441, source: "agensi full board 2026-11-20" },
  "CDP": { multiple: 0.1602, source: "agensi full board 2026-11-20" },
  "CDP Manager": { multiple: 0.1602, source: "agensi full board 2026-11-20 (CDP family)" },
  "Onchain Capital Allocator": { multiple: 0.1001, source: "agensi full board 2026-11-20" },
  "Chain": { multiple: 0.7271, source: "agensi full board 2026-11-20" },
  "Prediction Market": { multiple: 0.28, source: "agensi lite board 2026-11-17 (Polymarket 0.2822)" },
  "Yield Aggregator": { multiple: 0.23, source: "agensi lite board 2026-11-17 (CIAN 0.2303)" },
  "Lending": { multiple: 0.27, source: "agensi lite board 2026-11-17 (Tydro 0.2732)" },
  "Uncollateralized Lending": { multiple: 0.27, source: "agensi lite board 2026-11-17 (Lending family)" },
  "Dexs": { multiple: 0.25, source: "agensi lite board 2026-11-17 (Bittensor dTAO 0.245)" },
};
const FALLBACK_MULTIPLE = 0.2;
const FALLBACK_SOURCE = "fallback: median implied/TVL ratio of the 2026-11-17 lite board (0.20x)";

// Exclusion rules, from the brief: a candidate must still record no token
// and must not be a wrapped or staked product of one that trades, nor a
// versioned / pre-launch duplicate of a protocol already on the board.
function exclusionReason(row: SnapshotRow): string | null {
  const name = row.name.toLowerCase();
  if (row.slug === "solvbtc-lsts") return "Staked BTC product (SolvBTC LSTs): a staked product of BTC, which trades.";
  if (row.slug === "gtbtc") return "Wrapped/staked BTC product (Gate GTBTC): a staked product of BTC, which trades.";
  if (row.slug === "bitlayer-ybtc-family") return "Wrapped BTC product (YBTC family): a wrapped product of BTC, which trades.";
  if (row.slug === "reti-pooling") return "Staking pool product: a staked product, not a standalone protocol launch candidate.";
  if (row.slug === "zircuit-staking") return "Staking product: a staked product, not a standalone protocol launch candidate.";
  if (row.slug === "katana-pre-launch") return "Pre-launch farm with no live protocol product yet; nothing to farm today.";
  if (row.slug === "polymarket-perps") return "Versioned product of Polymarket International, which is already ranked on this board.";
  if (row.slug === "usdcx") return "Stablecoin wrapper (USDCx): a wrapped product of USDC, which trades.";
  if (name.includes("wrapped") || name.includes("wbtc")) return "Wrapped product of a token that trades.";
  return null;
}

function momentumFactor(tvl7d: number | null): number {
  if (tvl7d === null || !Number.isFinite(tvl7d)) return 1;
  const clamped = Math.max(-0.4, Math.min(0.4, tvl7d / 100));
  return 1 + 0.5 * clamped;
}

function confidenceFor(row: SnapshotRow): "high" | "medium" | "low" {
  if (row.source !== "dappradar-2026-12-09") return "low";
  if (row.slug === "symbiotic" || row.slug === "bittensor-dtao") return "low";
  if (row.notes?.includes("token launch would be a network token")) return "low";
  if (row.tvl_usd >= 100_000_000) return "high";
  if (row.tvl_usd >= 10_000_000) return "medium";
  return "low";
}

function positionSize(tvl: number): number {
  if (tvl >= 1_000_000_000) return 500;
  if (tvl >= 100_000_000) return 250;
  if (tvl >= 10_000_000) return 150;
  return 50;
}

function gasEstimate(chain: string): string {
  const cheap = ["Base", "Ink", "Arbitrum", "Optimism", "Polygon", "Solana", "Starknet", "Sui", "Aptos"];
  if (cheap.includes(chain)) return chain === "Solana" ? "$0.01-0.05" : "$0.10-0.50";
  if (chain === "Ethereum") return "$2-5";
  if (chain === "Bitcoin") return "$1-3";
  return "$0.50-2";
}

const ACTION_VERB: Record<string, string> = {
  "Risk Curators": "deposit into a curated vault",
  "Lending": "supply assets to the lending market and open a small borrow",
  "Uncollateralized Lending": "supply assets to the lending market",
  "CDP": "open a collateralized debt position",
  "CDP Manager": "open and actively manage a vault position",
  "Dexs": "provide liquidity to the main pool and swap weekly",
  "Prediction Market": "place small weekly prediction trades",
  "Yield Aggregator": "deposit into the yield vault",
  "Yield": "deposit into the yield vault",
  "Basis Trading": "deposit into the basis vault",
  "Derivatives": "open a small hedged perps position",
  "Options Vault": "open a small hedged options position",
  "Liquidity Manager": "deposit into a managed liquidity position",
  "Restaking": "restake through the protocol",
  "Restaked BTC": "restake BTC through the protocol",
  "Staking Pool": "stake through the pool",
  "Chain": "bridge assets in and use the chain's flagship app weekly",
  "Payments": "open a channel and route a small weekly payment",
  "OTC Marketplace": "complete a small OTC trade",
  "Collateral Markets": "deposit collateral into the restaking market",
  "Insurance": "buy a small cover position",
  "Farm": "deposit into the farm",
  "Leveraged Farming": "open a small leveraged farming position",
  "CeDeFi": "deposit into the CeDeFi vault",
  "Decentralized BTC": "bridge BTC in and use the protocol weekly",
  "Anchor BTC": "deposit BTC into the anchor vault",
  "Dual-Token Stablecoin": "mint the stablecoin against collateral",
  "Stablecoin Wrapper": "mint the wrapped stablecoin",
  "Crypto Card Issuer": "order the card and spend weekly",
  "Cross Chain Bridge": "bridge a small amount weekly",
};

function farmPlan(row: SnapshotRow, size: number): FarmStep[] {
  const chain = row.chains[0] ?? "Ethereum";
  const verb = ACTION_VERB[row.category] ?? "use the protocol";
  const gas = gasEstimate(chain);
  return [
    { step: 1, action: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Fund it on ${chain}.`, cost_usd: gas, time: "15 min" },
    { step: 2, action: `Deposit $${size} to ${row.name} on ${chain}: ${verb}.`, cost_usd: gas, time: "20 min" },
    { step: 3, action: `Do one qualifying action each week on ${row.name} (${verb}).`, cost_usd: gas, time: "10 min / week" },
    { step: 4, action: `Hold the position for at least 30 days so the activity is counted in more than one snapshot.`, cost_usd: "$0", time: "30+ days" },
    { step: 5, action: `Before you withdraw, open ${row.name}'s own points or rewards page and claim only from the link it publishes.`, cost_usd: "$0", time: "10 min" },
    { step: 6, action: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`, cost_usd: "$0", time: "5 min" },
    { step: 7, action: `Check ${row.name}'s own announcements once a week for a points program or a token: read the eligibility rules before you act, and never buy the token in its first hour of trading.`, cost_usd: "$0", time: "5 min / week" },
  ];
}

// Hand-tuned plans for the top 3 ranked rows (replaces the template).
const TOP_PLANS: Record<string, FarmStep[]> = {
  "sentora-curator": [
    { step: 1, action: "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Fund it with ETH on Ethereum.", cost_usd: "$2-5", time: "15 min" },
    { step: 2, action: "Deposit $500 into a Sentora curated vault on Ethereum (sentora.com) and keep the vault shares; Sentora is the largest Risk Curators candidate at $2.52B TVL.", cost_usd: "$2-5", time: "20 min" },
    { step: 3, action: "Each week, add a small deposit, rebalance, or vote in a Sentora vault so the wallet shows repeat activity, not a single deposit.", cost_usd: "$2-5", time: "10 min / week" },
    { step: 4, action: "Hold the position for at least 30 days, ideally 90, so the activity spans more than one snapshot.", cost_usd: "$0", time: "30-90 days" },
    { step: 5, action: "Before you withdraw, open Sentora's own points or rewards page and claim only from the link it publishes.", cost_usd: "$0", time: "10 min" },
    { step: 6, action: "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.", cost_usd: "$0", time: "5 min" },
    { step: 7, action: "Check Sentora's own announcements once a week for a points program or a token: read the eligibility rules before you act, and never buy the token in its first hour of trading.", cost_usd: "$0", time: "5 min / week" },
  ],
  "steakhouse-financial": [
    { step: 1, action: "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Fund it with USDC on Base.", cost_usd: "$0.10-0.50", time: "15 min" },
    { step: 2, action: "Deposit $500 into a Steakhouse Financial vault on Base (steakhouse.financial) and keep the shares; Steakhouse is the second-largest candidate at $2.06B TVL.", cost_usd: "$0.10-0.50", time: "20 min" },
    { step: 3, action: "Each week, make one qualifying action: a deposit, a borrow, a swap or a vote in a Steakhouse vault.", cost_usd: "$0.10-0.50", time: "10 min / week" },
    { step: 4, action: "Hold the position for at least 30 days so the activity is counted in more than one snapshot.", cost_usd: "$0", time: "30+ days" },
    { step: 5, action: "Before you withdraw, open Steakhouse's own points or rewards page and claim only from the link it publishes.", cost_usd: "$0", time: "10 min" },
    { step: 6, action: "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.", cost_usd: "$0", time: "5 min" },
    { step: 7, action: "Check Steakhouse's own announcements once a week for a points program or a token: read the eligibility rules before you act, and never buy the token in its first hour of trading.", cost_usd: "$0", time: "5 min / week" },
  ],
  "gauntlet": [
    { step: 1, action: "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Fund it with USDC on Base.", cost_usd: "$0.10-0.50", time: "15 min" },
    { step: 2, action: "Deposit $500 into a Gauntlet curated vault on Base (gauntlet.xyz) and keep the shares; Gauntlet is the third-largest candidate at $1.27B TVL.", cost_usd: "$0.10-0.50", time: "20 min" },
    { step: 3, action: "Each week, make one qualifying action: a deposit, a borrow, a swap or a vote in a Gauntlet vault.", cost_usd: "$0.10-0.50", time: "10 min / week" },
    { step: 4, action: "Hold the position for at least 30 days so the activity is counted in more than one snapshot.", cost_usd: "$0", time: "30+ days" },
    { step: 5, action: "Before you withdraw, open Gauntlet's own points or rewards page and claim only from the link it publishes.", cost_usd: "$0", time: "10 min" },
    { step: 6, action: "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.", cost_usd: "$0", time: "5 min" },
    { step: 7, action: "Check Gauntlet's own announcements once a week for a points program or a token: read the eligibility rules before you act, and never buy the token in its first hour of trading.", cost_usd: "$0", time: "5 min / week" },
  ],
};

function buildBoard(rows: SnapshotRow[]): BoardRow[] {
  const built: BoardRow[] = rows.map((row) => {
    const m = MULTIPLES[row.category] ?? { multiple: FALLBACK_MULTIPLE, source: FALLBACK_SOURCE };
    const momentum = momentumFactor(row.tvl_7d_pct);
    const size = positionSize(row.tvl_usd);
    const reason = exclusionReason(row);
    return {
      ...row,
      rank: null,
      status: reason ? "excluded" : "ranked",
      excluded_reason: reason,
      peer_multiple: m.multiple,
      multiple_source: m.source,
      momentum_factor: Math.round(momentum * 10000) / 10000,
      implied_value_usd: Math.round(row.tvl_usd * m.multiple * momentum),
      confidence: confidenceFor(row),
      farm_plan: TOP_PLANS[row.slug] ?? farmPlan(row, size),
      position_size_usd: size,
    };
  });
  const ranked = built.filter((r) => r.status === "ranked").sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  ranked.forEach((r, i) => { r.rank = i + 1; });
  return [...ranked, ...built.filter((r) => r.status === "excluded").sort((a, b) => b.implied_value_usd - a.implied_value_usd)];
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function money(n: number): string {
  if (n >= 1_000_000_000) return "$" + (n / 1_000_000_000).toFixed(2) + "B";
  if (n >= 1_000_000) return "$" + (n / 1_000_000).toFixed(1) + "M";
  if (n >= 1_000) return "$" + (n / 1_000).toFixed(1) + "K";
  return "$" + n.toFixed(0);
}

function buildDashboard(board: BoardRow[], snapshot: { as_of: string }): string {
  const dataJson = JSON.stringify(board).replace(/</g, "\\u003c");
  const categories = [...new Set(board.map((r) => r.category))].sort();
  const ranked = board.filter((r) => r.status === "ranked");
  const totalTvl = board.reduce((s, r) => s + r.tvl_usd, 0);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Token Launch Radar — Pre-Token DeFi Valuation</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#0f1115;color:#e8eaf0}
header{padding:24px 32px;background:#171a21;border-bottom:1px solid #2a2f3a}
h1{margin:0 0 6px;font-size:26px}
.sub{color:#9aa3b2;font-size:14px}
main{padding:20px 32px 48px;max-width:1200px}
.controls{display:flex;gap:10px;flex-wrap:wrap;margin:16px 0}
.controls input,.controls select{padding:8px 10px;border-radius:6px;border:1px solid #2a2f3a;background:#171a21;color:#e8eaf0}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{padding:8px 10px;border-bottom:1px solid #232833;text-align:left;vertical-align:top}
th{color:#9aa3b2;font-weight:600}
tr:hover td{background:#171a21}
a{color:#7cc4ff}
.badge{display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;background:#22304a}
.badge.low{background:#3a2a1a}.badge.medium{background:#3a3416}.badge.high{background:#173a22}
.excluded{opacity:.55}
.detail{background:#171a21;border:1px solid #2a2f3a;border-radius:10px;padding:20px;margin:16px 0}
.detail h2{margin-top:0}
ol li{margin:8px 0}
.note{color:#9aa3b2;font-size:13px}
button{padding:8px 14px;border-radius:6px;border:1px solid #2a2f3a;background:#22304a;color:#e8eaf0;cursor:pointer}
</style>
</head>
<body>
<header><h1>Token Launch Radar</h1><div class="sub">Pre-token DeFi protocols, ranked by implied launch value. Snapshot ${esc(snapshot.as_of)} (DefiLlama, via DappRadar). ${board.length} protocols, ${money(totalTvl)} combined TVL, ${ranked.length} ranked. Implied value = TVL &times; category peer multiple &times; momentum factor. No network needed: all data is embedded in this file.</div></header>
<main>
<div id="view"></div>
</main>
<script type="application/json" id="board-data">${dataJson}</script>
<script>
var board = JSON.parse(document.getElementById('board-data').textContent);
var cats = ${JSON.stringify(categories)};
function money(n){if(n>=1e9)return '$'+(n/1e9).toFixed(2)+'B';if(n>=1e6)return '$'+(n/1e6).toFixed(1)+'M';if(n>=1e3)return '$'+(n/1e3).toFixed(1)+'K';return '$'+n.toFixed(0);}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function chains(r){var c=r.chains.join(', ');return r.chains_more?c+' +'+r.chains_more: c;}
function render(){
  var h = location.hash;
  if(h.indexOf('#/protocol/')===0){ renderDetail(h.slice(11)); return; }
  renderBoard();
}
function renderBoard(){
  var q=(document.getElementById('q')?document.getElementById('q').value:'').toLowerCase();
  var cat=document.getElementById('cat')?document.getElementById('cat').value:'';
  var minTvl=document.getElementById('minTvl')?document.getElementById('minTvl').value:'0';
  var rankedOnly=document.getElementById('rankedOnly')?document.getElementById('rankedOnly').checked:false;
  var rows=board.filter(function(r){
    if(rankedOnly&&r.status!=='ranked')return false;
    if(cat&&r.category!==cat)return false;
    if(r.tvl_usd<+minTvl)return false;
    if(q&&(r.name.toLowerCase().indexOf(q)<0&&r.category.toLowerCase().indexOf(q)<0))return false;
    return true;
  });
  var html='<div class="controls">'
    +'<input id="q" placeholder="Search protocol or category" value="'+esc(q)+'">'
    +'<select id="cat"><option value="">All categories</option>'+cats.map(function(c){return '<option'+(c===cat?' selected':'')+'>'+esc(c)+'</option>';}).join('')+'</select>'
    +'<select id="minTvl"><option value="0">Any TVL</option><option value="100000000"'+(minTvl==='100000000'?' selected':'')+'>$100M+</option><option value="10000000"'+(minTvl==='10000000'?' selected':'')+'>$10M+</option><option value="1000000"'+(minTvl==='1000000'?' selected':'')+'>$1M+</option></select>'
    +'<label><input type="checkbox" id="rankedOnly"'+(rankedOnly?' checked':'')+'> Ranked only</label>'
    +'<span class="note">'+rows.length+' rows shown</span></div>'
    +'<table><tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th><th>TVL</th><th>7d</th><th>Implied value</th><th>Confidence</th><th>Status</th></tr>';
  rows.forEach(function(r){
    html+='<tr class="'+(r.status==='excluded'?'excluded':'')+'"><td>'+(r.rank===null?'—':r.rank)+'</td>'
      +'<td><a href="#/protocol/'+r.slug+'">'+esc(r.name)+'</a></td>'
      +'<td>'+esc(r.category)+'</td><td>'+esc(chains(r))+'</td>'
      +'<td>'+money(r.tvl_usd)+'</td><td>'+(r.tvl_7d_pct===null?'—':(r.tvl_7d_pct>0?'+':'')+r.tvl_7d_pct+'%')+'</td>'
      +'<td>'+money(r.implied_value_usd)+'</td>'
      +'<td><span class="badge '+r.confidence+'">'+r.confidence+'</span></td>'
      +'<td>'+r.status+(r.excluded_reason?' — '+esc(r.excluded_reason):'')+'</td></tr>';
  });
  html+='</table><p class="note">Excluded rows are still listed with their reason, so the whole watchlist is covered. Implied value is a ranking device, not a price prediction: a top-ranked protocol may never launch a token.</p>';
  document.getElementById('view').innerHTML=html;
  document.getElementById('q').addEventListener('input',renderBoard);
  document.getElementById('cat').addEventListener('change',renderBoard);
  document.getElementById('minTvl').addEventListener('change',renderBoard);
  document.getElementById('rankedOnly').addEventListener('change',renderBoard);
}
function renderDetail(slug){
  var r=null; board.forEach(function(x){if(x.slug===slug)r=x;});
  if(!r){document.getElementById('view').innerHTML='<p>Protocol not found.</p><p><a href="#">Back to board</a></p>';return;}
  var html='<p><a href="#">&larr; Back to board</a></p><div class="detail"><h2>'+esc(r.name)+'</h2>'
    +'<p>Rank '+(r.rank===null?'— (excluded)':'#'+r.rank)+' &middot; '+esc(r.category)+' &middot; '+esc(chains(r))+'</p>'
    +'<p>TVL '+money(r.tvl_usd)+' &middot; 7d '+(r.tvl_7d_pct===null?'—':r.tvl_7d_pct+'%')+' &middot; Implied value '+money(r.implied_value_usd)+' (multiple '+r.peer_multiple+'x, momentum '+r.momentum_factor+') &middot; Confidence <span class="badge '+r.confidence+'">'+r.confidence+'</span></p>'
    +'<p>Peer multiple source: '+esc(r.multiple_source)+'</p>'
    +(r.url?'<p>Site: <a href="'+esc(r.url)+'" target="_blank" rel="noopener">'+esc(r.url)+'</a></p>':'<p>Site: not listed in the snapshot</p>')
    +(r.notes?'<p class="note">Note: '+esc(r.notes)+'</p>':'')
    +(r.excluded_reason?'<p><b>Excluded:</b> '+esc(r.excluded_reason)+'</p>':'')
    +'<h3>Farm plan ('+r.farm_plan.length+' steps, suggested position $'+r.position_size_usd+')</h3><ol>'
    +r.farm_plan.map(function(s){return '<li>'+esc(s.action)+' <span class="note">('+esc(s.cost_usd)+', '+esc(s.time)+')</span></li>';}).join('')
    +'</ol></div>';
  document.getElementById('view').innerHTML=html;
  window.scrollTo(0,0);
}
window.addEventListener('hashchange',render);
render();
</script>
</body>
</html>
`;
}

function build(): void {
  const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as { as_of: string; rows: SnapshotRow[] };
  const board = buildBoard(snapshot.rows);
  const ranked = board.filter((r) => r.status === "ranked");
  const excluded = board.filter((r) => r.status === "excluded");
  const byCategory: Record<string, { count: number; leader: string; leader_implied: number }> = {};
  for (const r of ranked) {
    const c = byCategory[r.category] ?? { count: 0, leader: r.name, leader_implied: r.implied_value_usd };
    c.count += 1;
    byCategory[r.category] = c;
  }
  const dossier = {
    competition: { slug: "token-radar-01", title: "Build the best token launch radar", url: "https://make.fun/bounty/token-radar-01" },
    reward_usd: 1325,
    places_paid: 10,
    deadline: "2026-12-14T10:00:00Z (Mon Dec 14 2026 18:00 Beijing)",
    generated_at: new Date().toISOString(),
    snapshot: { as_of: snapshot.as_of, rows: snapshot.rows.length, source: "DefiLlama tokenless protocols via DappRadar Likely Airdrops (live DefiLlama data, refreshed every 12h); 1 row (Veda) from the published agensi board snapshot 2026-11-20" },
    method: {
      rule: "A candidate still records no token on DefiLlama and is not a wrapped or staked product of one that trades, nor a versioned or pre-launch duplicate of a protocol already on the board.",
      implied_value: "implied_value_usd = tvl_usd * peer_multiple * momentum_factor; momentum_factor = 1 + 0.5 * clamp(tvl_7d_pct/100, -0.4, 0.4); null 7d change gives 1.0.",
      multiples: MULTIPLES,
      fallback_multiple: { multiple: FALLBACK_MULTIPLE, source: FALLBACK_SOURCE },
      confidence: "high: TVL >= $100M on the 2026-12-09 source; medium: TVL >= $10M; low: TVL < $10M, older source, disputed token status (Symbiotic, Bittensor dTAO), or network infrastructure (Lightning Network).",
      farm_plan: "7 steps per row: fresh wallet, deposit (position size $50/$150/$250/$500 by TVL band), one qualifying action a week, hold 30+ days, claim only from the protocol's own published link, keep a farm log, check announcements weekly. Top 3 rows have hand-tuned plans.",
    },
    totals: {
      rows: board.length,
      ranked: ranked.length,
      excluded: excluded.length,
      combined_tvl_usd: board.reduce((s, r) => s + r.tvl_usd, 0),
      combined_implied_usd: ranked.reduce((s, r) => s + r.implied_value_usd, 0),
    },
    top_10: ranked.slice(0, 10).map((r) => ({ rank: r.rank, name: r.name, category: r.category, tvl_usd: r.tvl_usd, implied_value_usd: r.implied_value_usd, confidence: r.confidence })),
    category_leaders: byCategory,
    exclusions: excluded.map((r) => ({ name: r.name, reason: r.excluded_reason })),
    files: ["main.ts", "data/snapshot.json", "board.json", "dossier.json", "dashboard/index.html", "screenshots/board.png", "screenshots/detail.png", "screenshots/filtered.png", "README.md", "LICENSE", ".makefun/owner.json", "transcripts/transcripts.tar.gz"],
    caveats: [
      "No make.fun kit was downloaded in this session, so vendor/makefun-board.ts and dossier.json as the kit defines them are not present: dossier.json here is generated by main.ts with the same fields the entry needs. The kit's CLI (bundle / check / submit) still has to be run before submitting.",
      "The board is priced from the public DefiLlama snapshot as of 2026-12-09, not from the competition's sealed snapshot, so the platform's automatic threshold scoring may rank rows differently.",
      "Screenshots under screenshots/ are renders of the dashboard views made with PIL from the same board data (no browser is installed in this VM). Retake them in a real browser before submitting.",
      "No remote GitHub repository has been created yet and nothing has been submitted to make.fun; submission still needs the repo to be created and pushed, plus the payout wallet's signature, which only the account owner can do.",
      "Implied values are a ranking device, not a price prediction: a top-ranked protocol may never launch a token. Farming costs real gas and capital.",
    ],
  };
  mkdirSync(join(ROOT, "dashboard"), { recursive: true });
  writeFileSync(BOARD_PATH, JSON.stringify(board, null, 2) + "\n");
  writeFileSync(DOSSIER_PATH, JSON.stringify(dossier, null, 2) + "\n");
  writeFileSync(DASHBOARD_PATH, buildDashboard(board, snapshot));
  console.log(`board: ${board.length} rows (${ranked.length} ranked, ${excluded.length} excluded)`);
  console.log(`top 3: ${ranked.slice(0, 3).map((r) => `#${r.rank} ${r.name} ${money(r.implied_value_usd)}`).join(", ")}`);
  console.log(`wrote board.json, dossier.json, dashboard/index.html`);
}

function check(): void {
  const problems: string[] = [];
  if (!existsSync(BOARD_PATH)) problems.push("board.json missing");
  if (!existsSync(DOSSIER_PATH)) problems.push("dossier.json missing");
  if (!existsSync(DASHBOARD_PATH)) problems.push("dashboard/index.html missing");
  if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
  const board = JSON.parse(readFileSync(BOARD_PATH, "utf8")) as BoardRow[];
  const dossier = JSON.parse(readFileSync(DOSSIER_PATH, "utf8")) as { totals: { rows: number } };
  if (board.length < 100) problems.push(`board has ${board.length} rows, need at least 100`);
  if (dossier.totals.rows !== board.length) problems.push("dossier totals.rows does not match board length");
  const slugs = new Set<string>();
  for (const r of board) {
    if (slugs.has(r.slug)) problems.push(`duplicate slug ${r.slug}`);
    slugs.add(r.slug);
    if (!(r.implied_value_usd > 0)) problems.push(`${r.name}: implied_value_usd not positive`);
    if (!Array.isArray(r.farm_plan) || r.farm_plan.length !== 7) problems.push(`${r.name}: farm plan is not 7 steps`);
    if (r.status === "ranked" && r.rank === null) problems.push(`${r.name}: ranked but rank is null`);
    if (r.status === "excluded" && !r.excluded_reason) problems.push(`${r.name}: excluded without a reason`);
  }
  const ranked = board.filter((r) => r.status === "ranked");
  const sorted = [...ranked].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
  for (let i = 0; i < ranked.length; i++) if (ranked[i].rank !== i + 1) problems.push(`rank sequence broken at ${ranked[i].name}`);
  void sorted;
  const html = readFileSync(DASHBOARD_PATH, "utf8");
  if (/src="https?:\/\//.test(html)) problems.push("dashboard loads an external script");
  if (/href="https?:\/\//.test(html) && /<link/.test(html)) problems.push("dashboard loads an external stylesheet");
  if (/fetch\(|XMLHttpRequest/.test(html)) problems.push("dashboard fetches over the network");
  if (!html.includes("board-data")) problems.push("dashboard does not embed board data");
  for (const f of ["screenshots/board.png", "screenshots/detail.png", "screenshots/filtered.png"]) {
    if (!existsSync(join(ROOT, f))) problems.push(`${f} missing`);
  }
  if (problems.length) { console.error("CHECK FAILED:\n" + problems.join("\n")); process.exit(1); }
  console.log(`CHECK PASSED: ${board.length} rows (${ranked.length} ranked), dashboard is offline-safe, 3 screenshots present`);
}

if (process.argv.includes("--check")) check();
else build();
