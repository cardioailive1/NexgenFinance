/* "NexGenPredict": yes/no prediction market on practice credits. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var S = null, markets = [], open = false, view = null, category = 'All', side = 'yes', timer = null;
  var usd = function (c) { return '$' + (c / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var cents = function (v) { return v === null || v === undefined ? '-' : v + '\u00a2'; };
  var day = function (iso) { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); };

  function api(path, body) {
    var go = function () {
      return fetch(API_BASE + '/api/predict' + path, body === undefined ? { credentials: 'include' }
        : { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-NX-Trade': '1' }, body: JSON.stringify(body) });
    };
    return go().then(function (r) { return r.status === 401 ? refreshAuth().then(function (ok) { return ok ? go() : r; }) : r; })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error(j.error || 'Request failed (' + r.status + ')');
          return j;
        });
      });
  }
  var fail = function (e) { toast(e.message); };

  var style = document.createElement('style');
  style.textContent = [
    '#nxPredict{display:none;flex:1;min-width:0;min-height:0;overflow-y:auto;background:var(--bg)}',
    '.main.nx-pred-on>*:not(#nxPredict){display:none!important}.main.nx-pred-on>#nxPredict{display:block}',
    '.pd{max-width:1100px;margin:0 auto;padding:28px 24px 48px}.pd h2{font-family:var(--display);color:var(--strong);font-size:28px;letter-spacing:-.02em}',
    '.pd-top{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;align-items:flex-end;margin-bottom:14px}',
    '.pd-bal{text-align:right;font-size:12px;color:var(--muted)}.pd-bal b{display:block;font-size:22px;color:var(--strong)}',
    '.pd-warn{border:1px solid var(--b2);background:var(--a2);color:var(--dim);border-radius:12px;padding:10px 14px;font-size:12.5px;margin-bottom:18px}',
    '.pd-row{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}',
    '.pd-pill{font:inherit;font-size:12.5px;padding:6px 14px;border-radius:99px;border:1px solid var(--b2);background:transparent;color:var(--dim);cursor:pointer}.pd-pill.on{border-color:var(--accent);color:var(--accent);font-weight:700}',
    '.pd-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}',
    '.pd-card{display:flex;flex-direction:column;gap:12px;text-align:left;font:inherit;background:var(--surface);border:1px solid var(--b);border-radius:16px;padding:18px;box-shadow:var(--shadow);cursor:pointer;color:var(--dim)}.pd-card:hover{border-color:var(--accent)}',
    '.pd-card b{color:var(--strong);font-size:15px;line-height:1.4}.pd-card small{color:var(--muted);font-size:11.5px}',
    '.pd-px{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:auto}.pd-px span,.pd-px button{font:inherit;font-size:13px;font-weight:700;text-align:center;padding:9px;border-radius:10px;border:1px solid var(--b2);background:transparent;color:var(--green)}.pd-px span+span,.pd-px button+button{color:var(--red)}',
    '.pd-px button{cursor:pointer}.pd-px button.on{border-color:currentColor;background:var(--a2)}',
    '.pd-two{display:grid;grid-template-columns:1.3fr 1fr;gap:16px;align-items:start}.pd .panel{margin-bottom:16px}',
    '.pd-text{white-space:pre-wrap;font-size:13.5px;line-height:1.6;color:var(--dim)}',
    '.pd .fin-table button{font:inherit;font-size:12px;cursor:pointer;background:none;border:0;color:var(--accent)}',
    '@media(max-width:960px){.pd-grid{grid-template-columns:repeat(2,1fr)}.pd-two{grid-template-columns:1fr}}@media(max-width:620px){.pd-grid{grid-template-columns:1fr}.pd{padding:20px 14px}.pd-bal{text-align:left}}'
  ].join('');
  document.head.appendChild(style);

  var main = document.querySelector('.main'), tabs = $('moduleTabs');
  var root = document.createElement('div'); root.id = 'nxPredict'; main.appendChild(root);
  var tab = document.createElement('button');
  tab.className = 'module-tab'; tab.id = 'tabPredict'; tab.type = 'button'; tab.innerHTML = '&#x1F3AF; NexGenPredict'; tab.style.display = 'none';
  tabs.appendChild(tab);

  function panel(title, body) { return '<div class="panel"><div class="panel-title">' + title + '</div>' + body + '</div>'; }
  function table(head, rows, empty) { // cells must already be escaped
    if (!rows.length) return '<div class="nx-hint">' + empty + '</div>';
    return '<div style="overflow-x:auto"><table class="fin-table"><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  function input(id, label, attrs) { return '<div class="field-row single"><div><label class="field-label" for="' + id + '">' + label + '</label><input class="field-input" id="' + id + '" ' + (attrs || '') + '/></div></div>'; }
  function area(id, label, hint) { return '<div class="field-row single"><div><label class="field-label" for="' + id + '">' + label + '</label><textarea class="field-textarea" id="' + id + '" placeholder="' + hint + '"></textarea></div></div>'; }
  var btn = function (id, label, cls) { return '<button type="button" class="btn ' + (cls || 'btn-primary') + '" id="' + id + '">' + label + '</button>'; };

  function shell(body) {
    root.innerHTML = '<div class="pd"><div class="pd-top"><div><h2>NexGenPredict</h2><div class="nx-hint">Trade Yes or No on what happens next. Winning contracts pay $1.00.</div></div>' +
      '<div class="pd-bal">Available practice credits<b>' + usd(S.available) + '</b>of ' + usd(S.balance) + ' balance</div></div>' +
      '<div class="pd-warn">Practice market. Credits have no cash value, cannot be bought, and cannot be withdrawn.' + (S.halted ? ' <b>Trading is paused.</b>' : '') + (S.suspended ? ' <b>Your trading is suspended.</b>' : '') + '</div>' +
      '<div class="pd-row"><button type="button" class="pd-pill' + (view ? '' : ' on') + '" data-go="">Markets</button><button type="button" class="pd-pill' + (view === 'portfolio' ? ' on' : '') + '" data-go="portfolio">My portfolio</button>' +
      (S.admin ? '<button type="button" class="pd-pill' + (view === 'admin' ? ' on' : '') + '" data-go="admin">Run markets</button>' : '') + '</div>' + body + '</div>';
  }

  function showList() {
    var cats = ['All'].concat(S.categories);
    var shown = markets.filter(function (m) { return category === 'All' || m.category === category; });
    shell('<div class="pd-row">' + cats.map(function (c) { return '<button type="button" class="pd-pill' + (c === category ? ' on' : '') + '" data-cat="' + c + '">' + c + '</button>'; }).join('') + '</div>' +
      (shown.length ? '<div class="pd-grid">' + shown.map(function (m) {
        var state = m.status === 'settled' ? 'Settled: ' + m.outcome.toUpperCase() : m.status === 'closed' ? 'Closed, awaiting result' : 'Closes ' + day(m.closesAt);
        return '<button type="button" class="pd-card" data-go="' + esc(m.id) + '"><small>' + esc(m.category) + ' \u00b7 ' + m.volume + ' traded</small><b>' + esc(m.title) + '</b><small>' + esc(state) + '</small>' +
          '<div class="pd-px"><span>Yes ' + cents(m.buyYes) + '</span><span>No ' + cents(m.buyNo) + '</span></div></button>';
      }).join('') + '</div>' : panel('No markets yet', '<div class="nx-hint">' + (S.admin ? 'Open \u201cRun markets\u201d to create the first one.' : 'The first markets will appear here.') + '</div>')));
  }

  // The order form is kept across refreshes so typing is never lost.
  function ticket(m) {
    var p = $('pdPrice') ? $('pdPrice').value : (side === 'yes' ? m.buyYes : m.buyNo) || 50;
    var q = $('pdQty') ? $('pdQty').value : 10;
    if (m.status !== 'open') return panel('Order', '<div class="nx-hint">This market is no longer taking orders.</div>');
    if (S.admin) return panel('Order', '<div class="nx-hint">Administrators run the markets, so they cannot trade in them.</div>');
    return panel('Place an order', '<div class="pd-px" style="margin-bottom:14px"><button type="button" data-side="yes" class="' + (side === 'yes' ? 'on' : '') + '">Yes ' + cents(m.buyYes) + '</button><button type="button" data-side="no" class="' + (side === 'no' ? 'on' : '') + '">No ' + cents(m.buyNo) + '</button></div>' +
      input('pdPrice', 'Your price per contract (1 to 99 cents)', 'type="number" min="1" max="99" step="1" value="' + esc(String(p)) + '"') +
      input('pdQty', 'Contracts', 'type="number" min="1" max="' + S.limits.maxQty + '" step="1" value="' + esc(String(q)) + '"') +
      '<div class="nx-hint" id="pdCost" style="margin-bottom:12px"></div>' + btn('pdBuy', 'Buy ' + (side === 'yes' ? 'Yes' : 'No')) +
      '<div class="nx-hint">Buying the opposite side of a contract you hold closes it and pays the money back. Orders that do not match wait in the book.</div>');
  }
  function cost() {
    var el = $('pdCost'); if (!el) return;
    var p = Number($('pdPrice').value), q = Number($('pdQty').value);
    el.textContent = p >= 1 && p <= 99 && q >= 1 ? 'Costs up to ' + usd(p * q) + '. Pays ' + usd(100 * q) + ' if ' + side.toUpperCase() + ' wins.' : '';
  }

  function showMarket(m) {
    var levels = function (list, label) { return table([label + ' bids', 'Contracts'], list.slice(0, 6).map(function (l) { return [cents(l.price), l.qty]; }), 'No ' + label + ' orders'); };
    var html = '<div class="pd-two"><div>' +
      panel(esc(m.title), '<div class="panel-sub">' + esc(m.category) + ' \u00b7 ' + (m.status === 'settled' ? 'Settled ' + m.outcome.toUpperCase() : 'Closes ' + day(m.closesAt)) + ' \u00b7 ' + m.volume + ' traded \u00b7 last Yes price ' + cents(m.last) + '</div>' +
        '<div class="pd-text">' + esc(m.rules) + '</div><div class="nx-hint">Decided by: ' + esc(m.source) + '</div>' + (m.evidence ? '<div class="nx-hint">Result evidence: ' + esc(m.evidence) + '</div>' : '')) +
      panel('Order book', '<div class="pd-two" style="grid-template-columns:1fr 1fr">' + levels(m.book.yes, 'Yes') + levels(m.book.no, 'No') + '</div>') +
      panel('Recent trades', table(['When', 'Yes price', 'Contracts'], m.trades.map(function (t) { return [esc(day(t.at)), cents(t.yesPrice), t.qty]; }), 'No trades yet')) +
      '</div><div>' + ticket(m) +
      panel('Your position', '<div class="nx-hint">' + (m.position ? Math.abs(m.position) + ' ' + (m.position > 0 ? 'Yes' : 'No') + ' contracts' : 'None') + '</div>' +
        table(['Open order', 'Price', 'Left', ''], m.orders.map(function (o) { return [o.side.toUpperCase(), cents(o.price), o.qty, '<button type="button" data-cancel="' + esc(o.id) + '">Cancel</button>']; }), 'No open orders')) +
      '</div></div>';
    shell(html);
    if ($('pdBuy')) {
      $('pdPrice').oninput = $('pdQty').oninput = cost; cost();
      $('pdBuy').onclick = function () {
        this.disabled = true;
        api('/orders', { marketId: m.id, side: side, price: Number($('pdPrice').value), qty: Number($('pdQty').value) }).then(function (r) {
          toast(r.filled ? 'Bought ' + r.filled + (r.resting ? ', ' + r.resting + ' waiting' : '') : r.resting ? 'Order waiting in the book' : 'Cancelled: it would have matched your own order');
          return load();
        }).catch(function (e) { fail(e); if ($('pdBuy')) $('pdBuy').disabled = false; });
      };
    }
    root.querySelectorAll('[data-cancel]').forEach(function (b) {
      b.onclick = function () { api('/orders/' + encodeURIComponent(b.getAttribute('data-cancel')) + '/cancel', { marketId: m.id }).then(load).catch(function (e) { fail(e); load(); }); };
    });
  }

  function showPortfolio(p) {
    shell(panel('Open positions', table(['Market', 'Side', 'Contracts', 'Last Yes price'], p.positions.map(function (x) { return ['<button type="button" data-go="' + esc(x.id) + '">' + esc(x.title) + '</button>', x.side.toUpperCase(), x.qty, cents(x.last)]; }), 'No open positions')) +
      panel('History', table(['When', 'Market', 'What happened'], p.history.map(function (h) {
        return [esc(day(h.at)), esc(h.title), h.type === 'trade' ? 'Bought ' + h.qty + ' ' + h.side.toUpperCase() + ' at ' + cents(h.price) : 'Settled ' + h.outcome.toUpperCase() + ', paid ' + usd(h.paid)];
      }), 'Nothing yet')) + '<div class="nx-hint">Starting credits: ' + usd(p.granted) + '</div>');
  }

  function showAdmin() {
    var pending = markets.filter(function (m) { return m.status !== 'settled'; });
    shell('<div class="pd-two"><div>' + panel('New market', input('pdTitle', 'Yes or no question', 'maxlength="160" placeholder="Will the Fed cut rates at its next meeting?"') +
      '<div class="field-row single"><div><label class="field-label" for="pdCat">Category</label><select class="field-select field-input" id="pdCat">' + S.categories.map(function (c) { return '<option>' + c + '</option>'; }).join('') + '</select></div></div>' +
      area('pdRules', 'Rules: exactly what counts as Yes', 'Resolves Yes if ... Otherwise No.') + input('pdSource', 'Deciding source', 'maxlength="300" placeholder="Federal Reserve FOMC statement"') +
      input('pdCloses', 'Trading closes', 'type="datetime-local"') + btn('pdCreate', 'Open market')) + '</div><div>' +
      panel('Settle a market', pending.length ? '<div class="field-row single"><div><label class="field-label" for="pdWhich">Market</label><select class="field-select field-input" id="pdWhich">' + pending.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.title) + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="field-row single"><div><label class="field-label" for="pdOutcome">Result</label><select class="field-select field-input" id="pdOutcome"><option value="yes">Yes</option><option value="no">No</option><option value="void">Void (pays 50\u00a2 to each side)</option></select></div></div>' +
        area('pdEvidence', 'Evidence', 'What the source published, with a link and date') + btn('pdSettle', 'Settle and pay out') : '<div class="nx-hint">Nothing to settle.</div>') +
      panel('Controls', btn('pdHalt', S.halted ? 'Resume trading' : 'Pause all trading', 'btn-ghost') + input('pdEmail', 'User email', 'type="email"') + btn('pdSuspend', 'Suspend', 'btn-ghost') + ' ' + btn('pdRestore', 'Reinstate', 'btn-ghost')) + '</div></div>');
    var run = function (p, done) { p.then(function () { toast(done); return load(); }).catch(fail); };
    $('pdCreate').onclick = function () {
      var when = new Date($('pdCloses').value);
      run(api('/admin/markets', { title: $('pdTitle').value, category: $('pdCat').value, rules: $('pdRules').value, source: $('pdSource').value, closesAt: isNaN(when) ? '' : when.toISOString() }), 'Market opened');
    };
    if ($('pdSettle')) $('pdSettle').onclick = function () {
      if (!window.confirm('Settle this market as ' + $('pdOutcome').value.toUpperCase() + '? This cannot be undone.')) return;
      run(api('/admin/markets/' + encodeURIComponent($('pdWhich').value) + '/settle', { outcome: $('pdOutcome').value, evidence: $('pdEvidence').value }), 'Settled and paid');
    };
    $('pdHalt').onclick = function () { run(api('/admin/halt', { halted: !S.halted }), S.halted ? 'Trading resumed' : 'Trading paused'); };
    $('pdSuspend').onclick = function () { run(api('/admin/suspend', { email: $('pdEmail').value, suspended: true }), 'Suspended'); };
    $('pdRestore').onclick = function () { run(api('/admin/suspend', { email: $('pdEmail').value, suspended: false }), 'Reinstated'); };
  }

  var seq = 0;
  function load() {
    var at = ++seq, want = view;
    var extra = want === 'portfolio' ? api('/portfolio') : want && want !== 'admin' ? api('/markets/' + encodeURIComponent(want)) : api('/markets');
    return Promise.all([api('/status'), extra]).then(function (r) {
      if (at !== seq || !open) return;
      S = r[0];
      if (!S.visible) { tab.style.display = 'none'; return; }
      if (!want) { markets = r[1].markets; showList(); }
      else if (want === 'admin') { markets = r[1].markets; showAdmin(); }
      else if (want === 'portfolio') showPortfolio(r[1]);
      else showMarket(r[1]);
    });
  }
  root.addEventListener('click', function (e) {
    var el = e.target.closest('[data-go],[data-cat],[data-side]'); if (!el) return;
    if (el.hasAttribute('data-cat')) { category = el.getAttribute('data-cat'); showList(); return; }
    if (el.hasAttribute('data-side')) {
      side = el.getAttribute('data-side');
      if ($('pdPrice')) $('pdPrice').remove(); // take the new side's price
      load().catch(fail); return;
    }
    view = el.getAttribute('data-go') || null; side = 'yes'; root.innerHTML = ''; root.scrollTop = 0; load().catch(fail);
  });

  var leave = function () { if (!open) return; open = false; seq++; clearInterval(timer); main.classList.remove('nx-pred-on'); tab.className = 'module-tab'; $('sidebar').style.display = ''; };
  tabs.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && b !== tab) leave(); });
  var setModule = window.setModule;
  window.setModule = function (mod) { leave(); setModule(mod); };
  tab.onclick = function () {
    open = true; view = null; root.innerHTML = '';
    tabs.querySelectorAll('.module-tab').forEach(function (b) { b.className = 'module-tab'; });
    tab.className = 'module-tab active';
    main.classList.add('nx-pred-on'); $('sidebar').style.display = 'none';
    load().catch(fail);
    clearInterval(timer);
    // Refresh prices, but not while someone is in the middle of the admin forms.
    timer = setInterval(function () { if (view !== 'admin' && !document.hidden) load().catch(function () {}); }, 10000);
  };
  var signedIn = window.onSignedIn;
  window.onSignedIn = function (user) { signedIn(user); api('/status').then(function (s) { S = s; tab.style.display = s.visible ? '' : 'none'; }).catch(function () {}); };
})();
