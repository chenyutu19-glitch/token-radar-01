// Token Radar dashboard.
//
// A static page: no framework, no fetch, no network. All data arrives
// in the window.RADAR global that data.js writes beside this page.
// This script builds the header, the facts, the filters, the sortable
// table and the per-protocol detail drawer, and keeps the search,
// category and open protocol in the location hash so a link restores
// the same view.
//
// The farm plan in the detail drawer is rebuilt here from the row
// itself (category, chains, TVL, age), the same derivation the model
// uses for board.json — the compact rows in data.js carry no plan.

'use strict';

const DATA = window.RADAR;
const mount = document.getElementById('board');

// The view state: what the user typed, picked and opened. The sort
// starts on implied value, strongest first, which is also rank order.
const state = {
  query: '',
  category: '',
  tab: 'pre',
  sortKey: 'implied',
  sortDir: 'desc',
  openSlug: '',
};

// ------------------------------------------------------------------ text

/** Escape a value for an HTML text slot. */
function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

/** A dollar amount, compact: $2.75B, $464.9M, $37.0M, $800. */
function money(value) {
  if (value === null || value === undefined) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toLocaleString('en-US')}`;
}

/** The floor as prose: $50M rather than $50.0M. */
function floorLabel(value) {
  return money(value).replace(/\.0([BMK])$/, '$1');
}

/** A seven-day change with its sign: +5.64%, -2.19%, or — when unknown. */
function changeText(value) {
  if (value === null || value === undefined) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/** An age in days as years once it passes a year: 1.5y, 56d, or —. */
function ageText(days) {
  if (days === null || days === undefined) return '—';
  if (days >= 365) return `${(days / 365).toFixed(1)}y`;
  return `${days}d`;
}

/** A category label for display and filtering; uncategorised rows are Other. */
function categoryOf(row) {
  return row.category ?? 'Other';
}

/** The short source name for the header: the DefiLlama index, or the raw source. */
function sourceLabel(source) {
  return source.startsWith('DefiLlama') ? 'DefiLlama protocol index' : source;
}

// ------------------------------------------------------------------ farm plan

/** The capital one farm position needs, from the protocol's own TVL. */
function farmCapital(tvlUsd) {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols wait longer. */
function farmHoldDays(ageDays) {
  if (ageDays === null || ageDays === undefined) return 30;
  if (ageDays < 180) return 60;
  if (ageDays < 365) return 45;
  return 30;
}

/** The category's one action, in words a farmer can follow. */
function farmAction(row, capital, chain) {
  const kind = (row.category ?? '').toLowerCase();
  const name = row.name;
  if (kind.includes('lend') || kind.includes('cdp') || kind.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  }
  if (kind.includes('dex') || kind.includes('yield') || kind.includes('leveraged farm')) {
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  }
  if (kind.includes('bridge')) {
    return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  }
  if (kind.includes('staking') || kind.includes('restak')) {
    return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  }
  if (kind.includes('perpetual') || kind.includes('derivative')) {
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  }
  if (kind.includes('prediction')) {
    return `Fund $${capital} and place one market position on ${name}.`;
  }
  if (kind.includes('curator') || kind.includes('allocator')) {
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  }
  if (kind.includes('stable')) {
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  }
  if (kind.includes('rwa')) {
    return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  }
  if (kind.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's six farm steps, each an action with a cost and a time,
 * derived from the row's own record (category, chains, TVL, age).
 */
function farmPlan(row) {
  const chain = row.chains.length > 0 ? row.chains[0] : 'its main chain';
  const capital = farmCapital(row.tvl_usd);
  const hold = farmHoldDays(row.age_days);
  return [
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: farmAction(row, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

// ------------------------------------------------------------------ hash

/** Read the view state out of the hash: q, category and p (open protocol). */
function readHash() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  return {
    query: params.get('q') ?? '',
    category: params.get('category') ?? '',
    openSlug: params.get('p') ?? '',
  };
}

/** Write the view state back into the hash, without adding history entries. */
function writeHash() {
  const params = new URLSearchParams();
  if (state.query.trim() !== '') params.set('q', state.query.trim());
  if (state.category !== '') params.set('category', state.category);
  if (state.openSlug !== '') params.set('p', state.openSlug);
  const text = params.toString();
  const url = text === '' ? window.location.pathname + window.location.search : `#${text}`;
  window.history.replaceState(null, '', url);
}

// ------------------------------------------------------------------ sorting

/** The comparable behind one sort key for one row; null sorts last. */
function sortValue(row, key) {
  if (key === 'implied') return state.tab === 'live' ? (row.mcap_usd ?? 0) : row.implied_value_usd;
  if (key === 'tvl') return row.tvl_usd;
  if (key === 'change') return row.change_7d;
  if (key === 'age') return row.age_days ?? null;
  return null;
}

/** The tie-break: board rank for pre-token rows, market cap for live ones. */
function tieBreak(a, b) {
  if (state.tab === 'live') return (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || a.name.localeCompare(b.name);
  return (a.rank ?? 0) - (b.rank ?? 0);
}

/** Order two rows under the current sort: name alphabetically, the rest by number. */
function compareRows(a, b) {
  if (state.sortKey === 'name') {
    const byName = a.name.localeCompare(b.name);
    return state.sortDir === 'asc' ? byName : -byName;
  }
  const left = sortValue(a, state.sortKey);
  const right = sortValue(b, state.sortKey);
  if (left === null && right === null) return tieBreak(a, b);
  if (left === null) return 1;
  if (right === null) return -1;
  if (left !== right) return state.sortDir === 'asc' ? left - right : right - left;
  return tieBreak(a, b);
}

// ------------------------------------------------------------------ filtering

/** The rows of the current tab that pass the search and the category. */
function visibleRows() {
  const pool = state.tab === 'live' ? DATA.live : DATA.rows;
  const needle = state.query.trim().toLowerCase();
  const kept = pool.filter((row) => {
    if (state.category !== '' && categoryOf(row) !== state.category) return false;
    if (needle === '') return true;
    const haystack = [row.name, row.category ?? '', ...row.chains].join(' ').toLowerCase();
    return haystack.includes(needle);
  });
  return kept.sort(compareRows);
}

/** Every category on the board, A to Z, for the dropdown. */
function allCategories() {
  return [...new Set(DATA.rows.map(categoryOf))].sort((a, b) => a.localeCompare(b));
}

// ------------------------------------------------------------------ shell

/** The page's fixed frame: header, lede, facts, controls, table, model notes. */
function shellHtml() {
  const covered = DATA.board_size - DATA.early_size;
  const options = allCategories()
    .map((c) => `<option value="${esc(c)}">${esc(c)}</option>`)
    .join('');
  const m = DATA.model;
  return `<div class="shell">
  <div class="top">
    <div class="brand"><span class="mark"></span><span class="brand-name">Token Radar</span></div>
    <div class="top-meta"><span>Snapshot ${esc(DATA.as_of)}</span><span>${esc(sourceLabel(DATA.source))}</span><span>${esc(DATA.model_version)} model</span></div>
  </div>
  <div class="lede">
    <div>
      <h1>${DATA.watchlist_size} watchlist protocols, ranked by implied value</h1>
      <p>The watchlist is the floor: every protocol with at least ${floorLabel(DATA.floor_usd)} of TVL and no token on record. The early radar adds ${DATA.early_size} pre-token protocols below that floor. Implied value is a model, not a promise.</p>
    </div>
    <div class="facts">
      <div class="fact"><span>Watchlist covered</span><b>${covered} / ${DATA.watchlist_size}</b></div>
      <div class="fact"><span>Pre-token rows scored</span><b>${DATA.board_size}</b></div>
      <div class="fact"><span>Early rows below the floor</span><b>${DATA.early_size}</b></div>
      <div class="fact"><span>Live-token protocols set aside</span><b>${DATA.live_size}</b></div>
    </div>
  </div>
  <div class="controls">
    <div class="field">
      <label for="search">Search</label>
      <input id="search" type="search" placeholder="Search name, category or chain" value="${esc(state.query)}">
    </div>
    <div class="field">
      <label for="category">Category</label>
      <select id="category">
        <option value="">All categories</option>
        ${options}
      </select>
    </div>
    <div class="field">
      <label id="tab-label">Token status</label>
      <div class="tabs" role="group" aria-labelledby="tab-label">
        <button type="button" data-tab="pre" aria-pressed="true">Pre-token</button>
        <button type="button" data-tab="live" aria-pressed="false">Live token</button>
      </div>
    </div>
    <span class="count" id="count"></span>
  </div>
  <div class="panel">
    <div class="table-wrap">
      <table>
        <caption id="caption"></caption>
        <thead id="head"></thead>
        <tbody id="body"></tbody>
      </table>
    </div>
    <div class="empty" id="empty" hidden>
      <h2>No protocols match</h2>
      <p>Try a different search or a different category.</p>
      <button class="button primary" type="button" id="clear">Clear search and filters</button>
    </div>
  </div>
  <section class="panel model" aria-label="How the model scores">
    <h2>How the model scores</h2>
    <p class="formula">implied_value = TVL × peer_multiple × growth × maturity</p>
    <p class="formula">peer_multiple is the median market-cap / TVL of the live-token protocols in the same category, when the category has at least three of them; otherwise the overall median, ${DATA.peer_fallback}x. Every multiple is clamped to 0.05x–0.60x, so one thin category cannot dominate.</p>
    <p class="formula">growth is 1 + ${m.growth_weight} × clamp(7d TVL change, ${m.growth_floor}%, +${m.growth_cap}%). maturity is ${m.maturity_floor} + min(age_days, ${m.maturity_days}) / ${m.maturity_days} × ${m.maturity_range}; age is ${m.unknown_age_days} days when a protocol has no listing date.</p>
    <p class="formula">No protocol name is special-cased: one function scores every row.</p>
  </section>
</div>`;
}

// ------------------------------------------------------------------ table

/** The arrow on a sortable header: down for descending, up for ascending. */
function arrowFor(key) {
  if (state.sortKey !== key) return '';
  return state.sortDir === 'desc' ? ' ∨' : ' ∧';
}

/** The table head for the current tab. Rank and the value column share the implied-value sort. */
function headHtml() {
  const valueLabel = state.tab === 'live' ? 'Market cap' : 'Implied value';
  return `<tr>
    <th><button type="button" data-sort="implied">Rank${arrowFor('implied')}</button></th>
    <th><button type="button" data-sort="name">Protocol${arrowFor('name')}</button></th>
    <th><button type="button" data-sort="tvl">TVL${arrowFor('tvl')}</button></th>
    <th><button type="button" data-sort="change">7d${arrowFor('change')}</button></th>
    <th><button type="button" data-sort="age">Age${arrowFor('age')}</button></th>
    <th><button type="button" data-sort="implied">${valueLabel}${arrowFor('implied')}</button></th>
    <th>Token</th>
  </tr>`;
}

/** One table row: rank, name, TVL, 7d, age, value with a bar, token status. */
function rowHtml(row, position, topValue) {
  const live = state.tab === 'live';
  const value = live ? (row.mcap_usd ?? 0) : row.implied_value_usd;
  const width = topValue > 0 && value > 0 ? Math.max(2, Math.round((value / topValue) * 100)) : 0;
  const rank = live ? position + 1 : row.rank;
  const chains = row.chains.slice(0, 2).join(', ');
  const change = row.change_7d;
  const changeClass = change === null || change === undefined ? '' : change > 0 ? ' pos' : change < 0 ? ' neg' : '';
  const selected = state.openSlug === row.slug ? ' data-selected="true"' : '';
  return `<tr data-slug="${esc(row.slug)}" tabindex="0"${selected}>
    <td class="num">${rank}</td>
    <td><span class="name"><b>${esc(row.name)}</b><span class="sub">${esc(categoryOf(row))} on ${esc(chains === '' ? 'no chain listed' : chains)}</span></span></td>
    <td class="num">${money(row.tvl_usd)}</td>
    <td class="num${changeClass}">${changeText(change)}</td>
    <td class="num">${live ? '—' : ageText(row.age_days)}</td>
    <td><span class="implied"><span class="bar"><i style="width: ${width}%"></i></span><span class="num">${money(value)}</span></span></td>
    <td><span class="status">${live ? 'trading' : 'no token'}</span></td>
  </tr>`;
}

/** Refresh the caption, the head, the rows and the count for the current state. */
function refreshTable() {
  const rows = visibleRows();
  const live = state.tab === 'live';
  document.getElementById('caption').textContent = live
    ? 'Live-token protocols, largest market cap first. The market\u2019s own value, not a model.'
    : 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.';
  document.getElementById('head').innerHTML = headHtml();
  const topValue = rows.reduce((top, row) => Math.max(top, live ? (row.mcap_usd ?? 0) : row.implied_value_usd), 0);
  const body = document.getElementById('body');
  body.innerHTML = rows.map((row, i) => rowHtml(row, i, topValue)).join('');
  document.getElementById('count').textContent = `${rows.length} rows shown`;
  document.getElementById('empty').hidden = rows.length !== 0;
  document.querySelector('.table-wrap').hidden = rows.length === 0;
  document.querySelectorAll('[data-tab]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.tab === state.tab));
  });
}

// ------------------------------------------------------------------ detail

/** The drawer for a pre-token row: its model numbers, recomputed, and its farm plan. */
function preTokenDetail(row) {
  const recomputed = Math.max(1, Math.round(row.tvl_usd * row.peer_multiple * row.growth_multiplier * row.maturity_multiplier));
  const steps = farmPlan(row)
    .map((step) => `<li><b>${esc(step.text)}</b><span class="cost">Cost: ${esc(step.cost)}. Time: ${esc(step.time)}.</span></li>`)
    .join('');
  return `<div class="detail-head">
    <div>
      <span class="sub">Rank ${row.rank} of ${DATA.board_size}</span>
      <h2>${esc(row.name)}</h2>
      <p class="sub">${esc(categoryOf(row))} on ${esc(row.chains.join(', ') || 'no chain listed')}</p>
    </div>
    <button class="close" type="button">Close</button>
  </div>
  <div class="detail-section">
    <h3>Implied value</h3>
    <div class="equation">
      <div><span>TVL</span>${money(row.tvl_usd)}</div>
      <div><span>Peer multiple (${esc(categoryOf(row))})</span>${row.peer_multiple}x</div>
      <div><span>Seven-day growth</span>${changeText(row.change_7d)}</div>
      <div><span>Age with no token</span>${ageText(row.age_days)}</div>
      <div><span>Growth multiplier</span>${row.growth_multiplier}</div>
      <div><span>Maturity multiplier</span>${row.maturity_multiplier}</div>
      <div><span>Implied value</span>${money(recomputed)}</div>
    </div>
    <p class="sub">Model ${esc(DATA.model_version)}: the same function scores every protocol. The page recomputes this row as ${money(recomputed)}, the same number board.json carries. This is an estimate, not a price.</p>
  </div>
  <div class="detail-section">
    <h3>Farm plan</h3>
    <ol class="steps">${steps}</ol>
  </div>`;
}

/** The drawer for a live-token row: the market's own numbers, no model, no plan. */
function liveDetail(row, position) {
  return `<div class="detail-head">
    <div>
      <span class="sub">Live token ${position + 1} of ${DATA.live_size}</span>
      <h2>${esc(row.name)}</h2>
      <p class="sub">${esc(categoryOf(row))} on ${esc(row.chains.join(', ') || 'no chain listed')}</p>
    </div>
    <button class="close" type="button">Close</button>
  </div>
  <div class="detail-section">
    <h3>Market value</h3>
    <div class="equation">
      <div><span>TVL</span>${money(row.tvl_usd)}</div>
      <div><span>Market cap</span>${money(row.mcap_usd)}</div>
      <div><span>Seven-day growth</span>${changeText(row.change_7d)}</div>
    </div>
    <p class="sub">This protocol already trades, so the page shows the market\u2019s own value instead of a model estimate.</p>
  </div>`;
}

/** Find a row by slug across both tabs, returning the row, its tab and its position. */
function findRow(slug) {
  const boardAt = DATA.rows.findIndex((row) => row.slug === slug);
  if (boardAt !== -1) return { row: DATA.rows[boardAt], tab: 'pre', position: boardAt };
  const liveAt = DATA.live.findIndex((row) => row.slug === slug);
  if (liveAt !== -1) return { row: DATA.live[liveAt], tab: 'live', position: liveAt };
  return null;
}

const drawer = document.createElement('dialog');
drawer.className = 'detail';
drawer.setAttribute('aria-label', 'Protocol detail');
document.body.appendChild(drawer);

/** Open the drawer for a slug, switching tabs when the row lives on the other one. */
function openDetail(slug) {
  const found = findRow(slug);
  if (!found) return;
  if (found.tab !== state.tab) {
    state.tab = found.tab;
    state.sortKey = 'implied';
    state.sortDir = 'desc';
  }
  state.openSlug = slug;
  drawer.innerHTML = found.tab === 'live' ? liveDetail(found.row, found.position) : preTokenDetail(found.row);
  drawer.querySelector('.close').addEventListener('click', () => drawer.close());
  if (!drawer.open) drawer.showModal();
  refreshTable();
  writeHash();
}

/** Close the drawer and forget the open protocol. */
function closeDetail() {
  if (drawer.open) drawer.close();
}

drawer.addEventListener('click', (event) => {
  if (event.target === drawer) drawer.close();
});
drawer.addEventListener('close', () => {
  state.openSlug = '';
  refreshTable();
  writeHash();
});

// ------------------------------------------------------------------ wiring

/** A header click: same key flips direction, a new key sorts strongest first (name A to Z). */
function onSortClick(event) {
  const button = event.target.closest('[data-sort]');
  if (!button) return;
  const key = button.dataset.sort;
  if (state.sortKey === key) {
    state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
  } else {
    state.sortKey = key;
    state.sortDir = key === 'name' ? 'asc' : 'desc';
  }
  refreshTable();
}

/** A row click, or Enter or Space on a focused row, opens its detail. */
function onRowActivate(event) {
  const row = event.target.closest('tr[data-slug]');
  if (!row) return;
  if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
  if (event.type === 'keydown') event.preventDefault();
  openDetail(row.dataset.slug);
}

function wireUp() {
  const search = document.getElementById('search');
  search.addEventListener('input', () => {
    state.query = search.value;
    refreshTable();
    writeHash();
  });
  const category = document.getElementById('category');
  category.value = state.category;
  category.addEventListener('change', () => {
    state.category = category.value;
    refreshTable();
    writeHash();
  });
  document.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      state.tab = button.dataset.tab;
      state.sortKey = 'implied';
      state.sortDir = 'desc';
      refreshTable();
    });
  });
  document.getElementById('head').addEventListener('click', onSortClick);
  const body = document.getElementById('body');
  body.addEventListener('click', onRowActivate);
  body.addEventListener('keydown', onRowActivate);
  document.getElementById('clear').addEventListener('click', () => {
    state.query = '';
    state.category = '';
    search.value = '';
    category.value = '';
    refreshTable();
    writeHash();
  });
  window.addEventListener('hashchange', () => {
    const fromHash = readHash();
    state.query = fromHash.query;
    state.category = fromHash.category;
    search.value = fromHash.query;
    category.value = fromHash.category;
    if (fromHash.openSlug !== '' && fromHash.openSlug !== state.openSlug) {
      openDetail(fromHash.openSlug);
    } else if (fromHash.openSlug === '' && state.openSlug !== '') {
      closeDetail();
    }
    refreshTable();
  });
}

// ------------------------------------------------------------------ start

/** Build the page from the hash, then show the table and any linked protocol. */
function start() {
  if (!DATA) {
    mount.innerHTML = '<div class="shell"><p>Dashboard data failed to load.</p></div>';
    mount.setAttribute('aria-busy', 'false');
    return;
  }
  const fromHash = readHash();
  state.query = fromHash.query;
  if (allCategories().includes(fromHash.category)) state.category = fromHash.category;
  mount.innerHTML = shellHtml();
  wireUp();
  refreshTable();
  mount.setAttribute('aria-busy', 'false');
  if (fromHash.openSlug !== '') openDetail(fromHash.openSlug);
}

start();
