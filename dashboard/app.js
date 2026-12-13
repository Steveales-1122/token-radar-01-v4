// Token Radar dashboard: renders window.RADAR (written by main.ts into ../data.js).
// Board with search, category filter, watchlist toggle and sorting; a detail view
// per protocol with the model's own breakdown and farm plan; a model-audit panel
// showing the leave-one-out figures the program computed at runtime; and the
// live-token protocols kept apart from the ranked board. No network, no framework.

(function () {
  var R = window.RADAR;
  var rows = R.rows.slice();
  var selected = null;

  function $(id) { return document.getElementById(id); }
  function money(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }
  function pct(n) {
    if (n === null || n === undefined) return '—';
    var s = (n > 0 ? '+' : '') + n.toFixed(1) + '%';
    return '<span class="' + (n >= 0 ? 'up' : 'down') + '">' + s + '</span>';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* header meta */
  $('meta').innerHTML =
    'Snapshot <b>' + esc(R.as_of) + '</b> · model <b>' + esc(R.model) + '</b><br>' +
    '<b>' + R.counts.board + '</b> ranked · <b>' + R.counts.watchlist + '</b> watchlist · <b>' +
    R.counts.priced_peers + '</b> priced peers fitted';

  /* model audit panel */
  var f = R.fit;
  $('audit').innerHTML =
    '<div><h2>How the value is priced</h2>' +
    '<p class="formula">mcap = e<sup>' + f.a + '</sup> × TVL<sup>' + f.b + '</sup></p>' +
    '<p>An ordinary-least-squares size curve fitted at runtime on the snapshot\'s ' + f.priced_n +
    ' priced protocols, plus a per-category adjustment: the category\'s median log-residual, shrunk by n/(n+10) so thin categories cannot swing a price. ' +
    'The band on each row is the model\'s own leave-one-out spread (×' + f.loo.band_low_x + ' to ×' + f.loo.band_high_x + '), not a promise.</p></div>' +
    '<div><h2>Leave-one-out audit</h2><table>' +
    '<tr><th>Model</th><th>Median log err</th><th>Within 2×</th><th>Spearman</th></tr>' +
    '<tr><td>This radar (size curve)</td><td class="win">' + f.loo.v4.median_log_err + '</td><td class="win">' + (f.loo.v4.within_2x * 100).toFixed(1) + '%</td><td class="win">' + f.loo.v4.spearman + '</td></tr>' +
    '<tr><td>Previous (category multiple)</td><td>' + f.loo.v3.median_log_err + '</td><td>' + (f.loo.v3.within_2x * 100).toFixed(1) + '%</td><td>' + f.loo.v3.spearman + '</td></tr>' +
    '</table></div>' +
    '<div><h2>What it means</h2><p class="verdict">Each priced protocol is hidden in turn and re-priced from the other ' + (f.priced_n - 1) +
    '. The size curve lands <b>' + (f.loo.v4.within_2x * 100).toFixed(1) + '%</b> of them within a factor of two of their real market cap, against ' +
    (f.loo.v3.within_2x * 100).toFixed(1) + '% for the multiple-based model this entry replaces. Every figure here is recomputed by the program at runtime.</p></div>';

  /* category filter options */
  var cats = [];
  rows.forEach(function (r) { var c = r.category || 'Uncategorised'; if (cats.indexOf(c) < 0) cats.push(c); });
  cats.sort();
  $('cat').innerHTML = '<option value="">All categories</option>' + cats.map(function (c) {
    return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
  }).join('');

  function visible() {
    var q = $('q').value.trim().toLowerCase();
    var cat = $('cat').value;
    var watchOnly = $('watchOnly').checked;
    var sort = $('sort').value;
    var list = rows.filter(function (r) {
      if (cat && (r.category || 'Uncategorised') !== cat) return false;
      if (watchOnly && !r.watchlist) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    if (sort === 'tvl') list.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    else if (sort === 'change') list.sort(function (a, b) { return (b.change_7d ?? -1e9) - (a.change_7d ?? -1e9); });
    else if (sort === 'age') list.sort(function (a, b) { return (b.age ?? -1) - (a.age ?? -1); });
    else list.sort(function (a, b) { return a.rank - b.rank; });
    return list;
  }

  function renderBoard() {
    var list = visible();
    $('count').textContent = list.length + ' of ' + rows.length + ' protocols shown';
    $('empty').hidden = list.length > 0;
    $('rows').innerHTML = list.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (selected === r.slug ? ' class="sel"' : '') + '>' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + (r.watchlist ? '<span class="tag watch">watchlist</span>' : '') +
        '<div class="pslug">' + esc(r.slug) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + '</div></td>' +
        '<td>' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="num band">' + money(r.low_usd) + ' – ' + money(r.high_usd) + '</td></tr>';
    }).join('');
    Array.prototype.forEach.call($('rows').querySelectorAll('tr'), function (tr) {
      tr.addEventListener('click', function () { select(tr.getAttribute('data-slug')); });
    });
  }

  function renderDetail() {
    var r = rows.filter(function (x) { return x.slug === selected; })[0] || rows[0];
    selected = r.slug;
    var age = r.age === null ? 'not reported' : r.age + ' days (' + esc(r.listed_at) + ')';
    $('detail').innerHTML =
      '<h2>#' + r.rank + ' ' + esc(r.name) + '</h2>' +
      '<div class="dsub">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) +
      (r.watchlist ? ' · <b>house watchlist</b>' : ' · early radar, below the $50M floor') + '</div>' +
      '<div class="big">' + money(r.implied_value_usd) + '</div>' +
      '<div class="bigsmall">implied launch value · leave-one-out band ' + money(r.low_usd) + ' – ' + money(r.high_usd) + '</div>' +
      '<div class="kv">' +
      '<div><span>TVL</span>' + money(r.tvl_usd) + '</div>' +
      '<div><span>7-day TVL change</span>' + pct(r.change_7d) + '</div>' +
      '<div><span>Curve price</span>' + money(r.curve_usd) + '</div>' +
      '<div><span>Category adjustment</span>' + (r.cat_adj >= 0 ? '+' : '') + r.cat_adj.toFixed(3) + ' log (' + r.cat_peers + ' priced peer' + (r.cat_peers === 1 ? '' : 's') + ')</div>' +
      '<div><span>Tracked since</span>' + age + '</div>' +
      '<div><span>Token</span>none recorded</div>' +
      '</div>' +
      '<h3>Why this value</h3><ul class="breakdown">' +
      r.breakdown.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') +
      '</ul>' +
      '<h3>Farm plan</h3><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol>';
  }

  function select(slug) {
    selected = slug;
    renderBoard();
    renderDetail();
  }

  /* live-token strip */
  $('live').innerHTML = R.live.map(function (p) {
    return '<div class="livecard"><div class="n">' + esc(p.name) + '</div>' +
      '<div class="v">' + money(p.mcap_usd) + ' mcap</div>' +
      '<div class="s">' + esc(p.category || 'Uncategorised') + ' · TVL ' + money(p.tvl_usd) + ' · 7d ' + pct(p.change_7d) + '</div></div>';
  }).join('');

  ['q', 'cat', 'watchOnly', 'sort'].forEach(function (id) {
    $(id).addEventListener('input', renderBoard);
    $(id).addEventListener('change', renderBoard);
  });

  /* deep links used for the screenshots: #detail=<slug>, #cat=<category>, #watch=1 */
  var hash = location.hash.replace(/^#/, '');
  hash.split('&').forEach(function (part) {
    var kv = part.split('=');
    if (kv[0] === 'cat') $('cat').value = decodeURIComponent(kv[1] || '');
    if (kv[0] === 'watch') $('watchOnly').checked = true;
    if (kv[0] === 'q') $('q').value = decodeURIComponent(kv[1] || '');
  });
  var detailSlug = null;
  hash.split('&').forEach(function (part) {
    var kv = part.split('=');
    if (kv[0] === 'detail') detailSlug = decodeURIComponent(kv[1] || '');
  });
  selected = detailSlug && rows.some(function (r) { return r.slug === detailSlug; }) ? detailSlug : rows[0].slug;
  renderBoard();
  renderDetail();
})();
