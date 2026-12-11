// Token Radar's page. It reads window.RADAR (written beside dashboard/ by main.ts), renders the ranked
// board, the live-token comparables that price it, the protocols it sets aside, and a detail view with
// each protocol's model arithmetic and farm plan. No network: every figure shown is in data.js.
//
// The model sandbox re-runs the same arithmetic lib/model.ts ran, on the rows data.js carries, so a
// reader can re-price the board and the code that ranks it is the code they are looking at.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;
  var S = D.model.spec;
  var state = {
    tab: 'radar', q: '', cat: 'all', chain: 'all', minTvl: 0, watchOnly: false,
    sort: 'value', dir: -1, sel: null,
    gw: S.growth_weight, tr: S.tenure_range, cm: 1,
  };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function dirOf(n) {
    if (n === null || n === undefined || !isFinite(n) || Math.abs(n) < 0.05) return 'flat';
    return n > 0 ? 'up' : 'down';
  }
  function age(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + 'y';
    if (days >= 365) return '1y';
    return Math.round(days) + 'd';
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  // The model, as lib/model.ts states it: tvl x comparable multiple x growth x tenure.
  function growthOf(row) {
    var p = clamp(row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d, S.growth_floor, S.growth_cap);
    return { pct: p, mult: clamp(1 + (p / 100) * state.gw, S.growth_mult_floor, S.growth_mult_cap) };
  }
  function tenureOf(row) {
    var a = row.age_days === null || row.age_days === undefined ? S.unknown_age_days : row.age_days;
    return S.tenure_floor + (clamp(a, 0, S.tenure_days) / S.tenure_days) * state.tr;
  }
  function valueOf(row) {
    var g = growthOf(row);
    return Math.max(S.value_floor, Math.round(row.tvl_usd * row.model.comp * state.cm * g.mult * tenureOf(row)));
  }
  function bandOf(row) {
    var base = valueOf(row);
    var k = base / row.implied_value_usd;
    return { lo: Math.round(row.implied_low_usd * k), hi: Math.round(Math.max(row.implied_high_usd * k, base)) };
  }

  function categories() {
    var set = {};
    D.board.forEach(function (r) { if (r.category) set[r.category] = 1; });
    return Object.keys(set).sort();
  }
  function chains() {
    var set = {};
    D.board.forEach(function (r) { (r.chains || []).forEach(function (c) { set[c] = 1; }); });
    return Object.keys(set).sort();
  }

  function ranked() {
    var rows = D.board.map(function (r) { return { row: r, v: valueOf(r) }; });
    rows.sort(function (a, b) { return b.v - a.v || b.row.tvl_usd - a.row.tvl_usd || (a.row.slug < b.row.slug ? -1 : 1); });
    rows.forEach(function (x, i) { x.rank = i + 1; });
    return rows;
  }

  function filtered(all) {
    var q = state.q.trim().toLowerCase();
    return all.filter(function (x) {
      var r = x.row;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.minTvl && r.tvl_usd < state.minTvl) return false;
      if (state.watchOnly && !r.on_watchlist) return false;
      return true;
    }).sort(function (a, b) {
      var d = state.dir;
      if (state.sort === 'name') return d * (a.row.name < b.row.name ? -1 : 1);
      if (state.sort === 'tvl') return d * (a.row.tvl_usd - b.row.tvl_usd);
      if (state.sort === 'growth') return d * ((a.row.change_7d || 0) - (b.row.change_7d || 0));
      if (state.sort === 'age') return d * ((a.row.age_days || 0) - (b.row.age_days || 0));
      if (state.sort === 'rank') return d * (a.rank - b.rank);
      return d * (a.v - b.v);
    });
  }

  function ratioBar(v, max) {
    return '<span class="ratio"><i style="width:' + Math.max(1, Math.min(100, (v / max) * 100)).toFixed(1) + '%"></i></span>';
  }

  /* ---------- header ---------- */
  function renderStamps() {
    var st = D.stats;
    var stamps = [
      ['protocols accounted', st.accounted.toLocaleString('en-US'), ''],
      ['record no token', st.pre_token.toLocaleString('en-US'), ''],
      ['ranked on the board', st.on_board.toLocaleString('en-US'), ''],
      ['watchlist covered', st.watchlist_on_board.toLocaleString('en-US') + '/' + st.watchlist.toLocaleString('en-US'), ''],
      ['live-token comparables', st.comparables.toLocaleString('en-US'), ''],
      ['implied value on the board', usd(st.total_implied), 'gold'],
    ];
    document.getElementById('stamps').innerHTML = stamps.map(function (s) {
      return '<div class="stamp ' + s[2] + '"><b>' + esc(s[1]) + '</b><span>' + esc(s[0]) + '</span></div>';
    }).join('');
    renderAccounting();
  }

  function renderAccounting() {
    var host = document.getElementById('accounting');
    if (!host) return;
    var st = D.stats;
    var total = Math.max(1, st.accounted);
    var cv = D.model.curve;
    var note = cv
      ? 'Size curve fitted on ' + cv.n + ' live-token multiples; leave-one-out median miss ×' + cv.loo.median.toFixed(2) +
        ', ' + Math.round(cv.loo.within3 * 100) + '% within 3× · ' + esc(D.as_of) + ' snapshot · no network'
      : '';
    host.innerHTML = '<div class="acct-bar">' +
      '<i class="ranked" style="width:' + (st.on_board / total * 100).toFixed(2) + '%"></i>' +
      '<i class="aside" style="width:' + (st.sidelined / total * 100).toFixed(2) + '%"></i>' +
      '<i class="live" style="width:' + (st.live_token / total * 100).toFixed(2) + '%"></i></div>' +
      '<div class="acct-key"><span><i class="ranked"></i>' + st.on_board + ' ranked</span>' +
      '<span><i class="aside"></i>' + st.sidelined + ' set aside</span>' +
      '<span><i class="live"></i>' + st.live_token + ' live-token</span>' +
      '<b>' + st.accounted + ' accounted</b></div>' +
      (note ? '<p class="acct-note">' + note + '</p>' : '');
  }

  function renderTabs() {
    var items = [
      ['radar', 'Radar', D.board.length],
      ['live', 'Live comparables', D.live.length],
      ['aside', 'Set aside', D.sidelined.length],
      ['method', 'Method', ''],
    ];
    document.getElementById('tabs').innerHTML = items.map(function (t) {
      return '<button class="tab" role="tab" data-tab="' + t[0] + '" aria-selected="' + (state.tab === t[0]) + '">' +
        esc(t[1]) + (t[2] === '' ? '' : '<i>' + t[2].toLocaleString('en-US') + '</i>') + '</button>';
    }).join('');
  }

  /* ---------- rail ---------- */
  function renderRail() {
    var cats = categories(), ch = chains();
    var html = '<section><h2 class="block">Filter the board</h2>' +
      '<label class="field"><span>Search protocol</span><input type="search" id="q" placeholder="name or slug" value="' + esc(state.q) + '"></label>' +
      '<div class="row2">' +
        '<label class="field"><span>Category</span><select id="cat"><option value="all">All categories</option>' +
          cats.map(function (c) { return '<option value="' + esc(c) + '"' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
        '</select></label>' +
        '<label class="field"><span>Chain</span><select id="chain"><option value="all">All chains</option>' +
          ch.map(function (c) { return '<option value="' + esc(c) + '"' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
        '</select></label>' +
      '</div>' +
      '<label class="field"><span>Minimum TVL</span><select id="tvl">' +
        [[0, 'Any size'], [5e7, '$50M and up'], [2.5e8, '$250M and up'], [1e9, '$1B and up'], [5e9, '$5B and up']].map(function (o) {
          return '<option value="' + o[0] + '"' + (state.minTvl === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') +
      '</select></label>' +
      '<label class="check"><input type="checkbox" id="wl"' + (state.watchOnly ? ' checked' : '') + '> Watchlist only</label>' +
    '</section>';

    html += '<section><h2 class="block">Re-price the model</h2>' +
      slider('gw', 'Growth weight', state.gw, 0, 0.8, 0.05, state.gw.toFixed(2)) +
      slider('tr', 'Tenure premium', state.tr, 0, 0.8, 0.02, state.tr.toFixed(2)) +
      slider('cm', 'Comparable multiple', state.cm, 0.5, 2, 0.05, state.cm.toFixed(2) + '×') +
      '<p class="hint">Every rank below is recomputed from the snapshot figures as you drag: the number on the board and the arithmetic in the page are the same function.</p>' +
      '<button class="ghost" id="reset">Reset to ' + esc(D.model.version) + ' defaults</button>' +
    '</section>';

    html += '<section><h2 class="block">Where the multiple comes from</h2>' +
      '<p class="hint">One size curve, fitted on ' + D.model.curve.n + ' live-token multiples: mcap ≈ ' + Math.round(Math.exp(D.model.curve.a)).toLocaleString('en-US') + ' × TVL^' + D.model.curve.b.toFixed(2) + '. The multiple falls from <b>' + D.model.size_bands[0].band.p50.toFixed(2) + '×</b> under $100M to <b>' + D.model.size_bands[D.model.size_bands.length - 1].band.p50.toFixed(2) + '×</b> at $2B+. Leave-one-out median miss <b>×' + D.model.curve.loo.median.toFixed(2) + '</b>; ' + Math.round(D.model.curve.loo.within3 * 100) + '% within 3×.</p>' +
    '</section>';
    document.getElementById('rail').innerHTML = html;
  }

  function slider(id, label, val, min, max, step, shown) {
    return '<div class="slider"><div class="lab"><span>' + esc(label) + '</span><b id="' + id + '-v">' + esc(shown) + '</b></div>' +
      '<input type="range" id="' + id + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '"></div>';
  }

  /* ---------- radar view ---------- */
  function renderRadar() {
    var all = ranked();
    var rows = filtered(all);
    var top = rows.slice().sort(function (a, b) { return b.v - a.v; }).slice(0, 3);
    var filteredNow = state.q.trim() !== '' || state.cat !== 'all' || state.chain !== 'all' || state.minTvl > 0 || state.watchOnly;
    var intro = filteredNow
      ? rows.length.toLocaleString('en-US') + ' of ' + all.length.toLocaleString('en-US') + ' ranked rows match the filters; the cards show the top three of them.'
      : esc(D.stats.watchlist) + ' watchlist protocols and ' + esc(D.stats.on_board - D.stats.watchlist) +
        ' other pre-token protocols outside the watchlist, priced from the snapshot of ' + esc(D.as_of) +
        ' · ' + esc(D.stats.accounted) + ' accounted.';
    var html = '<div class="spot-head"><h1>Next launches to farm</h1><p>' + intro + '</p></div>';
    html += '<div class="spot">' + top.map(function (x) {
      var r = x.row;
      return '<button class="card" data-slug="' + esc(r.slug) + '">' +
        '<span class="rk">RANK ' + x.rank + (r.on_watchlist ? ' · WATCHLIST' : ' · OTHER') + '</span>' +
        '<h3>' + esc(r.name) + '</h3>' +
        '<span class="cat">' + esc(r.category || 'uncategorised') + ' · ' + esc((r.chains || []).slice(0, 2).join(', ')) + '</span>' +
        '<div class="val">' + usd(x.v) + '</div>' +
        '<div class="sub">' + usd(r.tvl_usd) + ' TVL · ' + pct(r.change_7d) + ' 7d · ' + age(r.age_days) + ' tokenless</div>' +
        '<div class="planline"><span class="verdict v-' + r.farm.verdict + '">' + esc(r.farm.verdict.toUpperCase()) + '</span><span>' + esc(r.farm.short) + ' hold</span></div>' +
        '<div class="why">' + esc(firstAction(r)) + '</div>' +
      '</button>';
    }).join('') + '</div>';

    if (rows.length === 0) {
      html += '<div class="empty">No protocol matches those filters.</div>';
    } else {
    html += sortBar() + '<div class="table-wrap board-table"><table><thead><tr>' +
      th('rank', '#') + th('name', 'Protocol') + '<th>Category</th>' + th('tvl', 'TVL') + th('growth', '7d') +
      th('age', 'Tokenless') +       th('value', 'Implied value') + '<th>Plan</th><th></th>' +
      '</tr></thead><tbody>';
    var maxShown = Math.max.apply(null, rows.map(function (x) { return x.v; }).concat([1]));
    html += rows.map(function (x) {
      var r = x.row;
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="rk">' + x.rank + '</td>' +
        '<td class="name"><b>' + esc(r.name) + '</b>' + (r.on_watchlist ? '<span class="chip wl">watchlist</span>' : '') +
          '<span class="meta">' + esc(r.slug) + '</span></td>' +
        '<td class="meta">' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num"><span class="' + dirOf(r.change_7d) + '">' + pct(r.change_7d) + '</span></td>' +
        '<td class="num">' + age(r.age_days) + '</td>' +
        '<td class="num val"><b>' + usd(x.v) + '</b><span class="bar"><i style="width:' + Math.max(1, Math.min(100, (x.v / maxShown) * 100)).toFixed(1) + '%"></i></span></td>' +
        '<td class="plan"><span class="verdict v-' + r.farm.verdict + '">' + esc(r.farm.verdict.toUpperCase()) + '</span><span class="plan-sub">' + esc(r.farm.short) + '</span></td>' +
        '<td class="go">›</td></tr>';
    }).join('');
    html += '</tbody></table></div>';
    }
    html += '<p class="count">Showing ' + rows.length.toLocaleString('en-US') +
      (rows.length === all.length ? ' ranked rows' : ' of ' + all.length.toLocaleString('en-US') + ' ranked rows') +
      ' · every row is in the page · click any row for its model and farm plan · implied value is this radar\'s claim, not make.fun\'s</p>';
    return html;
  }

  var SORT_OPTIONS = [['rank', '#'], ['name', 'Protocol'], ['tvl', 'TVL'], ['growth', '7d'], ['age', 'Tokenless'], ['value', 'Implied value']];
  function sortBar() {
    var opts = SORT_OPTIONS.map(function (o) {
      return '<option value="' + o[0] + '"' + (state.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    }).join('');
    return '<div class="sort-bar"><label><span>Sort</span><select id="sortm">' + opts + '</select></label>' +
      '<button class="sort-dir" id="dirm" aria-label="Reverse the sort order">' + (state.dir < 0 ? '↓' : '↑') + '</button></div>';
  }

  function th(key, label) {
    var on = state.sort === key ? ' data-on="1"' : '';
    var arrow = state.sort === key ? (state.dir < 0 ? ' ↓' : ' ↑') : '';
    return '<th class="num"><button data-sort="' + key + '"' + on + '>' + label + arrow + '</button></th>';
  }

  function firstAction(row) {
    var step = (row.farm_plan && row.farm_plan[0]) || null;
    if (!step) return '';
    var t = step.text.split('. ')[0];
    if (t.length > 128) t = t.slice(0, 125).replace(/[\s,;:]+\S*$/, '') + '…';
    return t;
  }

  /* ---------- live ---------- */
  function renderLive() {
    var rows = D.live;
    var max = 1;
    rows.forEach(function (r) { max = Math.max(max, r.ratio); });
    var cv = D.model.curve;
    return '<div class="spot-head"><h1>What the market already pays for a token</h1><p>' +
      esc(D.live.length) + ' protocols with a live token and a TVL: the training set for one size curve.</p></div>' +
      '<div class="method"><p>Nothing here is hardcoded. The model fits one log-log curve across all ' + cv.n + ' live-token multiples: <code>mcap ≈ ' + Math.round(Math.exp(cv.a)).toLocaleString('en-US') + ' × TVL^' + cv.b.toFixed(2) + '</code> (R² ' + cv.r2.toFixed(2) + '). The multiple falls with size — <b>' + D.model.size_bands[0].band.p50.toFixed(2) + '×</b> under $100M, <b>' + D.model.size_bands[D.model.size_bands.length - 1].band.p50.toFixed(2) + '×</b> at $2B+ — because the market pays less per dollar of TVL at size. The bands on the method page show the spread around that curve; the curve, not a category median, prices every row.</p></div>' +
      '<div class="table-wrap live-table" style="margin-top:16px"><table class="tight"><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">MCap / TVL</th><th class="num">7d</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td><b>' + esc(r.name) + '</b></td><td class="meta">' + esc(r.category || '—') + '</td>' +
          '<td class="num">' + usd(r.tvl_usd) + '</td><td class="num">' + usd(r.mcap_usd) + '</td>' +
          '<td class="num">' + ratioBar(r.ratio, max) + r.ratio.toFixed(2) + '×</td>' +
          '<td class="num"><span class="' + dirOf(r.change_7d) + '">' + pct(r.change_7d) + '</span></td></tr>';
      }).join('') +
      '</tbody></table></div><p class="count">All ' + D.live.length + ' live-token comparables, by market cap.</p>';
  }

  /* ---------- set aside ---------- */
  function renderAside() {
    return '<div class="spot-head"><h1>Set aside, and why</h1><p>Pre-token records the radar does not rank as launch candidates — kept visible so the line is auditable.</p></div>' +
      '<div class="table-wrap aside-table"><table class="tight"><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th>Why it is not a launch candidate</th></tr></thead><tbody>' +
      D.sidelined.map(function (r) {
        return '<tr><td><b>' + esc(r.name) + '</b><span class="meta">' + esc(r.slug) + '</span></td>' +
          '<td class="meta">' + esc(r.category || '—') + '</td>' +
          '<td class="num">' + usd(r.tvl_usd) + '</td>' +
          '<td class="meta">' + esc(r.reason) + '</td></tr>';
      }).join('') +
      '</tbody></table></div><p class="count">All ' + D.sidelined.length.toLocaleString('en-US') + ' protocols set aside; the ' + esc(D.stats.watchlist) + ' watchlist protocols are never set aside.</p>';
  }

  /* ---------- method ---------- */
  function renderMethod() {
    var bands = D.model.size_bands;
    var cv = D.model.curve;
    var farmYears = S.farm_age_days / 365;
    return '<div class="spot-head"><h1>The model, in full</h1><p>' + esc(D.model.version) + ' · measured on the snapshot of ' + esc(D.as_of) + '</p></div>' +
      '<div class="method">' +
      '<p><code>implied = tvl_usd × comparable multiple × growth × tenure</code></p>' +
      '<p><b>Comparable multiple.</b> A log-log size curve fitted on the ' + cv.n + ' live-token protocols: <code>mcap ≈ ' + Math.round(Math.exp(cv.a)).toLocaleString('en-US') + ' × TVL^' + cv.b.toFixed(3) + '</code> (R² ' + cv.r2.toFixed(2) + ' in log space). The multiple falls with size — <b>' + bands[0].band.p50.toFixed(2) + '×</b> under $100M, <b>' + bands[1].band.p50.toFixed(2) + '×</b> at $100M-$500M, <b>' + bands[3].band.p50.toFixed(2) + '×</b> at $1B-$2B — because the market pays less per dollar of TVL at size. A flat market median would price a $2.75B protocol like a $30M one; every row here is read off the curve. It is measured from the snapshot, never typed in: change the snapshot and the curve moves.</p>' +
      '<p><b>How wrong is it?</b> Leave one live protocol out, refit the curve, and price it: the median miss is <b>×' + cv.loo.median.toFixed(2) + '</b>, ' + Math.round(cv.loo.within3 * 100) + '% land within 3×, and the central half of the misses is ×' + cv.q25.toFixed(2) + ' to ×' + cv.q75.toFixed(2) + '. The range in each detail view is that central half, not a confidence interval; the curve explains part of the spread (R² ' + cv.r2.toFixed(2) + '), and the rest is category, team and narrative, which the snapshot does not carry.</p>' +
      '<p><b>Growth.</b> <code>1 + clamp(change_7d, −60, +150)/100 × ' + S.growth_weight + '</code>, so a week of inflow raises the claim and a week of outflow lowers it, but neither can swamp the TVL a protocol actually holds.</p>' +
      '<p><b>Tenure.</b> <code>' + S.tenure_floor + ' + min(days since DefiLlama began tracking it, ' + S.tenure_days + ')/' + S.tenure_days + ' × ' + S.tenure_range + '</code>: the snapshot dates a protocol from the day DefiLlama began tracking it, which is the only proxy it carries for how long it has run at size without a token. A protocol tracked for years carries more unexpressed value than one listed last month. The snapshot has no listing date for some protocols; those are priced at ' + S.unknown_age_days + ' days, the middle of its own range.</p>' +
      '<p><b>The board.</b> ' + D.stats.on_board + ' pre-token protocols ranked by implied value, the ' + esc(D.stats.watchlist) + ' watchlist protocols among them plus ' + (D.stats.on_board - D.stats.watchlist) + ' other pre-token protocols outside the watchlist. Among the ' + esc(D.stats.accounted) + ' protocols the snapshot accounts for, ' + esc(D.stats.on_board) + ' are ranked, ' + esc(D.stats.sidelined) + ' are set aside with a reason, and ' + esc(D.stats.live_token) + ' already carry a live token. The page shows every ranked row, every set-aside record and all ' + esc(D.stats.comparables) + ' live-token comparables, not a top slice: the ' + esc(D.stats.live_token - D.stats.comparables) + ' live-token protocols without both a TVL and a market cap are counted in the ' + esc(D.stats.live_token) + ' but not priced, and the watchlist is the floor, never the ceiling.</p>' +
      '<p><b>The verdict.</b> FARM means $' + Math.round(S.farm_tvl_floor / 1e6) + 'M or more of TVL and ' + (farmYears === 1 ? '1 year' : farmYears + ' years') + ' or more tokenless; WATCH means $' + Math.round(S.watch_tvl_floor / 1e6) + 'M or more; THIN is below $' + Math.round(S.watch_tvl_floor / 1e6) + 'M. The label is a size-and-age filter for the plan, not a launch forecast.</p>' +
      '<p><b>Reproducibility.</b> main.ts reads the sealed snapshot, writes board.json, data.js, this page and the dossier; it uses no clock, no randomness and no network, so two runs write the same bytes.</p>' +
      '</div>' +
      '<div class="caveat"><b>What this cannot tell you</b><p>It cannot tell you whether a token will launch, when, on which chain, or at what price. The watchlist is DefiLlama\'s record of protocols that record no token, not proof that none exists; every row here says "records no token", never "has none". The snapshot has no token promises, points programmes or unlock terms; the farm plans are a reading of each category\'s mechanics, not confirmation that a programme exists — check the protocol\'s docs before you deposit.</p></div>' +
      '<p class="count" style="margin-top:18px">The bands below are the market\'s measured multiple in each TVL band; the curve above smooths across them, and the counts show how thin the upper bands are.</p>' +
      '<div class="table-wrap" style="margin-top:8px"><table class="tight"><thead><tr><th>TVL band</th><th class="num">Comparables</th><th class="num">25th</th><th class="num">Median</th><th class="num">75th</th></tr></thead><tbody>' +
      bands.map(function (b) {
        return '<tr><td>' + esc(b.label) + '</td><td class="num">' + b.band.n + '</td><td class="num">' + b.band.p25.toFixed(2) + '×</td><td class="num"><b>' + b.band.p50.toFixed(2) + '×</b></td><td class="num">' + b.band.p75.toFixed(2) + '×</td></tr>';
      }).join('') +
      '<tr><td><b>All live tokens</b></td><td class="num">' + D.model.global.n + '</td><td class="num">' + D.model.global.p25.toFixed(2) + '×</td><td class="num"><b>' + D.model.global.p50.toFixed(2) + '×</b></td><td class="num">' + D.model.global.p75.toFixed(2) + '×</td></tr>' +
      '</tbody></table></div>';
  }

  /* ---------- detail ---------- */
  function renderDrawer() {
    var host = document.getElementById('drawer');
    if (!state.sel) { host.hidden = true; host.innerHTML = ''; return; }
    var pair = ranked().filter(function (x) { return x.row.slug === state.sel; })[0];
    if (!pair) { host.hidden = true; return; }
    var r = pair.row, g = growthOf(r), t = tenureOf(r), band = bandOf(r), v = pair.v, f = r.farm;
    var hiMax = Math.max(band.hi * 1.05, v * 1.15);
    var left = (band.lo / hiMax) * 100;
    var span = ((band.hi - band.lo) / hiMax) * 100;
    var tick = Math.min(99, (v / hiMax) * 100);

    var plan = (r.farm_plan || []).map(function (s) {
      return '<li><p>' + esc(s.text) + '</p><div class="tags"><span class="tag cost">' + esc(s.cost) + '</span><span class="tag">' + esc(s.time) + '</span></div></li>';
    }).join('');

    host.innerHTML =
      '<button class="close" id="close">Close</button>' +
      '<div class="eyebrow">Rank ' + pair.rank + ' of ' + D.board.length + (r.on_watchlist ? ' · on the watchlist' : ' · off the watchlist') + '</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="meta">' + esc(r.category || 'uncategorised') + ' · ' + esc((r.chains || []).join(', ') || 'no chains recorded') + '</div>' +
      '<div class="verdict-row"><span class="verdict v-' + f.verdict + '">' + esc(f.verdict.toUpperCase()) + '</span><span class="meta">' +
        (f.verdict === 'farm' ? 'size and age clear the $' + Math.round(S.farm_tvl_floor / 1e6) + 'M / ' + (S.farm_age_days / 365) + 'y bars' : f.verdict === 'watch' ? 'size clears $' + Math.round(S.watch_tvl_floor / 1e6) + 'M; age or size is short of the farm bar' : 'below the $' + Math.round(S.watch_tvl_floor / 1e6) + 'M floor: a research lead, not a position') + '</span></div>' +
      '<div class="hero"><b>' + usd(v) + '</b><span>implied token value</span></div>' +
      '<div class="range"><i style="left:' + left.toFixed(1) + '%;width:' + Math.max(2, span).toFixed(1) + '%"></i><b style="left:' + tick.toFixed(1) + '%"></b></div>' +
      '<div class="range-lbl"><span>' + usd(band.lo) + ' · 25th</span><span>' + usd(v) + '</span><span>' + usd(band.hi) + ' · 75th</span></div>' +
      '<div class="glance">' +
        '<div><span>Ticket</span><b>' + usd(f.ticket_usd) + '</b></div>' +
        '<div><span>Gas</span><b>' + usd(f.gas_usd) + '</b></div>' +
        '<div><span>Open</span><b>' + esc(f.open) + '</b></div>' +
        '<div><span>Hold</span><b>' + esc(f.hold) + '</b></div>' +
      '</div>' +
      '<p class="note">' + esc(f.summary) + '. The range is the central half of the size curve\'s misses, not a confidence interval.</p>' +
      '<h3>The arithmetic</h3>' +
      '<div class="waterfall">' +
        '<div class="wf"><span>TVL on ' + esc(D.as_of) + '</span><b>' + usd(r.tvl_usd) + '</b></div>' +
        '<div class="wf"><span>Comparable multiple<em>' + esc(r.model.comp_source) + ' (' + r.model.comp_n + ' measured)' + (state.cm === 1 ? '' : ' × sandbox ' + state.cm.toFixed(2)) + '</em></span><b>× ' + (r.model.comp * state.cm).toFixed(3) + '</b></div>' +
        '<div class="wf"><span>Seven-day growth<em>' + pct(r.change_7d) + ' clamped, weight ' + state.gw.toFixed(2) + '</em></span><b>× ' + g.mult.toFixed(3) + '</b></div>' +
        '<div class="wf"><span>Tenure tokenless<em>' + age(r.age_days) + ', premium ' + state.tr.toFixed(2) + '</em></span><b>× ' + t.toFixed(3) + '</b></div>' +
        '<div class="wf total"><span>Implied token value</span><b>' + usd(v) + '</b></div>' +
      '</div>' +
      '<p class="note">The board carries ' + usd(pair.row.implied_value_usd) + ' at ' + esc(D.model.version) + '\'s own settings; this panel recomputes from the figures, so the two agree unless the sandbox is off its defaults.</p>' +
      '<h3>How to farm it</h3>' +
      '<ol class="plan">' + plan + '</ol>' +
      '<p class="note">' + esc(r.name) + ' records no token on DefiLlama as of ' + esc(D.as_of) + ' — that is a record, not proof; the protocol may hold a token its record does not carry. Nothing here is financial advice, and an implied value is this radar\'s claim, not a price.</p>';
    host.hidden = false;
  }

  /* ---------- wiring ---------- */
  function renderMain() {
    var host = document.getElementById('radar');
    document.body.setAttribute('data-tab', state.tab);
    if (state.tab === 'radar') host.innerHTML = renderRadar();
    else if (state.tab === 'live') host.innerHTML = renderLive();
    else if (state.tab === 'aside') host.innerHTML = renderAside();
    else host.innerHTML = renderMethod();
    renderDrawer();
  }

  function renderAll() {
    renderStamps();
    renderTabs();
    renderRail();
    renderMain();
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    var tabBtn = t.closest ? t.closest('.tab[data-tab]') : null;
    if (tabBtn) { state.tab = tabBtn.getAttribute('data-tab'); state.sel = null; renderAll(); return; }
    var sortBtn = t.closest ? t.closest('[data-sort]') : null;
    if (sortBtn) {
      var key = sortBtn.getAttribute('data-sort');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
      renderMain();
      return;
    }
    var row = t.closest ? t.closest('[data-slug]') : null;
    if (row) { state.sel = row.getAttribute('data-slug'); renderDrawer(); return; }
    if (t.id === 'dirm') { state.dir = -state.dir; renderMain(); return; }
    if (t.id === 'close') { state.sel = null; renderDrawer(); return; }
    if (t.id === 'reset') {
      state.gw = S.growth_weight; state.tr = S.tenure_range; state.cm = 1;
      renderAll();
    }
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'q') { state.q = t.value; renderMain(); return; }
    if (t.id === 'cat') { state.cat = t.value; renderMain(); return; }
    if (t.id === 'chain') { state.chain = t.value; renderMain(); return; }
    if (t.id === 'tvl') { state.minTvl = Number(t.value); renderMain(); return; }
    if (t.id === 'wl') { state.watchOnly = t.checked; renderMain(); return; }
    if (t.id === 'sortm') { state.sort = t.value; state.dir = t.value === 'name' ? 1 : -1; renderMain(); return; }
    if (t.id === 'gw' || t.id === 'tr' || t.id === 'cm') {
      var v = Number(t.value);
      if (t.id === 'gw') state.gw = v;
      else if (t.id === 'tr') state.tr = v;
      else state.cm = v;
      var lab = document.getElementById(t.id + '-v');
      if (lab) lab.textContent = t.id === 'cm' ? v.toFixed(2) + '×' : v.toFixed(2);
      renderMain();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.sel) { state.sel = null; renderDrawer(); }
  });

  renderAll();
})();
