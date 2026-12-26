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
  // The page's esc() leaves quotes alone, so values inside attributes need this as well.
  var attr = function (v) { return esc(String(v)).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); };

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

  var test = function () { return S && (S.mode === 'test' || S.mode === 'live'); }; // the full customer flow
  var real = function () { return S && S.mode === 'live'; };
  var external = function (u) { if (/^https:\/\//.test(u || '')) window.location.assign(u); };
  var pill = function (v, label) { return '<button type="button" class="pd-pill' + (view === v ? ' on' : '') + '" data-go="' + v + '">' + label + '</button>'; };
  var money = function (v) { return Math.round(Number(v) * 100); };
  var post = function (path, body, done) { return api(path, body).then(function (r) { if (done) toast(done); return load().then(function () { return r; }); }).catch(fail); };

  function shell(body) {
    root.innerHTML = '<div class="pd"><div class="pd-top"><div><h2>NexGenPredict</h2><div class="nx-hint">Trade Yes or No on what happens next. Winning contracts pay $1.00.</div></div>' +
      '<div class="pd-bal">Available ' + (real() ? 'balance' : test() ? 'simulated balance' : 'practice credits') + '<b>' + usd(S.available) + '</b>of ' + usd(S.balance) + ' balance</div></div>' +
      '<div class="pd-warn">' + (real() ? (S.open ? '<b>Real money.</b> You can lose everything you put in.' : '<b>Not open.</b> Real-money trading has not been switched on.') : test() ? '<b>Test mode.</b> All money is simulated. Nothing is charged or paid.' : 'Practice market. Credits have no cash value, cannot be bought, and cannot be withdrawn.') + (S.halted ? ' <b>Trading is paused.</b>' : '') + (S.suspended ? ' <b>Your trading is suspended.</b>' : '') + '</div>' +
      '<div class="pd-row"><button type="button" class="pd-pill' + (view ? '' : ' on') + '" data-go="">Markets</button><button type="button" class="pd-pill' + (view === 'portfolio' ? ' on' : '') + '" data-go="portfolio">My portfolio</button>' +
      (test() && !S.admin ? pill('account', 'Account and funds') : '') +
      (S.admin ? pill('admin', 'Run markets') + pill('revenue', 'Revenue') + (test() ? pill('compliance', 'Compliance') : '') : '') + '</div>' + body + '</div>';
  }

  function showList() {
    var cats = ['All'].concat(S.categories);
    var shown = markets.filter(function (m) { return category === 'All' || m.category === category; });
    shell('<div class="pd-row">' + cats.map(function (c) { return '<button type="button" class="pd-pill' + (c === category ? ' on' : '') + '" data-cat="' + c + '">' + c + '</button>'; }).join('') + '</div>' +
      (shown.length ? '<div class="pd-grid">' + shown.map(function (m) {
        var state = m.status === 'settled' ? 'Settled: ' + m.outcome.toUpperCase() : m.status === 'closed' ? 'Closed, awaiting result' : 'Closes ' + day(m.closesAt);
        return '<button type="button" class="pd-card" data-go="' + attr(m.id) + '"><small>' + esc(m.category) + ' \u00b7 ' + m.volume + ' traded</small><b>' + esc(m.title) + '</b><small>' + esc(state) + '</small>' +
          '<div class="pd-px"><span>Yes ' + cents(m.buyYes) + '</span><span>No ' + cents(m.buyNo) + '</span></div></button>';
      }).join('') + '</div>' : panel('No markets yet', '<div class="nx-hint">' + (S.admin ? 'Open \u201cRun markets\u201d to create the first one.' : 'The first markets will appear here.') + '</div>')));
  }

  // The order form is kept across refreshes so typing is never lost.
  function ticket(m) {
    var p = $('pdPrice') ? $('pdPrice').value : (side === 'yes' ? m.buyYes : m.buyNo) || 50;
    var q = $('pdQty') ? $('pdQty').value : 10;
    if (m.status !== 'open') return panel('Order', '<div class="nx-hint">This market is no longer taking orders.</div>');
    if (test() && !S.admin && S.blocked) return panel('Order', '<div class="nx-hint">' + esc(S.blocked) + '.</div><button type="button" class="btn btn-primary" data-go="account">Go to Account and funds</button>');
    if (S.admin) return panel('Order', '<div class="nx-hint">Administrators run the markets, so they cannot trade in them.</div>');
    return panel('Place an order', '<div class="pd-px" style="margin-bottom:14px"><button type="button" data-side="yes" class="' + (side === 'yes' ? 'on' : '') + '">Yes ' + cents(m.buyYes) + '</button><button type="button" data-side="no" class="' + (side === 'no' ? 'on' : '') + '">No ' + cents(m.buyNo) + '</button></div>' +
      input('pdPrice', 'Your price per contract (1 to 99 cents)', 'type="number" min="1" max="99" step="1" value="' + esc(String(p)) + '"') +
      input('pdQty', 'Contracts', 'type="number" min="1" max="' + S.limits.maxQty + '" step="1" value="' + esc(String(q)) + '"') +
      '<div class="nx-hint" id="pdCost" style="margin-bottom:12px"></div>' + btn('pdBuy', 'Buy ' + (side === 'yes' ? 'Yes' : 'No')) +
      (S.feeBps ? '<div class="nx-hint">Fee: ' + (S.feeBps / 10000) + ' \u00d7 contracts \u00d7 price \u00d7 (1 \u2212 price), rounded up to the cent. Only orders that trade immediately pay it.</div>' : '') +
      '<div class="nx-hint">Buying the opposite side of a contract you hold closes it and pays the money back. Orders that do not match wait in the book.</div>');
  }
  function cost() {
    var el = $('pdCost'); if (!el) return;
    var p = Number($('pdPrice').value), q = Number($('pdQty').value);
    var fee = Math.ceil(S.feeBps * q * Math.min(p, 50) * (100 - Math.min(p, 50)) / 1e6);
    el.textContent = p >= 1 && p <= 99 && q >= 1 ? 'Costs up to ' + usd(p * q) + (S.feeBps ? ' plus a fee of up to ' + usd(fee) + ' if it trades right away' : '') + '. Pays ' + usd(100 * q) + ' if ' + side.toUpperCase() + ' wins.' : '';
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
        table(['Open order', 'Price', 'Left', ''], m.orders.map(function (o) { return [o.side.toUpperCase(), cents(o.price), o.qty, '<button type="button" data-cancel="' + attr(o.id) + '">Cancel</button>']; }), 'No open orders')) +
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
    shell(panel('Open positions', table(['Market', 'Side', 'Contracts', 'Last Yes price'], p.positions.map(function (x) { return ['<button type="button" data-go="' + attr(x.id) + '">' + esc(x.title) + '</button>', x.side.toUpperCase(), x.qty, cents(x.last)]; }), 'No open positions')) +
      panel('History', table(['When', 'Market', 'What happened'], p.history.map(function (h) {
        return [esc(day(h.at)), esc(h.title), h.type === 'fee' ? 'Trading fee ' + usd(h.paid) : h.type === 'trade' ? 'Bought ' + h.qty + ' ' + h.side.toUpperCase() + ' at ' + cents(h.price) : 'Settled ' + h.outcome.toUpperCase() + ', paid ' + usd(h.paid)];
      }), 'Nothing yet')) + '<div class="nx-hint">Starting credits: ' + usd(p.granted) + '</div>');
  }

  function showAdmin() {
    var pending = markets.filter(function (m) { return m.status !== 'settled'; });
    shell('<div class="pd-two"><div>' + panel('New market', input('pdTitle', 'Yes or no question', 'maxlength="160" placeholder="Will the Fed cut rates at its next meeting?"') +
      '<div class="field-row single"><div><label class="field-label" for="pdCat">Category</label><select class="field-select field-input" id="pdCat">' + S.categories.map(function (c) { return '<option>' + c + '</option>'; }).join('') + '</select></div></div>' +
      area('pdRules', 'Rules: exactly what counts as Yes', 'Resolves Yes if ... Otherwise No.') + input('pdSource', 'Deciding source', 'maxlength="300" placeholder="Federal Reserve FOMC statement"') +
      input('pdCloses', 'Trading closes', 'type="datetime-local"') + btn('pdCreate', 'Open market')) + '</div><div>' +
      panel('Settle a market', pending.length ? '<div class="field-row single"><div><label class="field-label" for="pdWhich">Market</label><select class="field-select field-input" id="pdWhich">' + pending.map(function (m) { return '<option value="' + attr(m.id) + '">' + esc(m.title) + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="field-row single"><div><label class="field-label" for="pdOutcome">Result</label><select class="field-select field-input" id="pdOutcome"><option value="yes">Yes</option><option value="no">No</option><option value="void">Void (pays 50\u00a2 to each side)</option></select></div></div>' +
        area('pdEvidence', 'Evidence', 'What the source published, with a link and date') + btn('pdSettle', 'Settle and pay out') : '<div class="nx-hint">Nothing to settle.</div>') +
      panel('Controls', btn('pdHalt', S.halted ? 'Resume trading' : 'Pause all trading', 'btn-ghost') + input('pdEmail', 'User email', 'type="email"') + btn('pdSuspend', 'Suspend', 'btn-ghost') + ' ' + btn('pdRestore', 'Reinstate', 'btn-ghost')) + '</div></div>');
    var run = function (p, done) { p.then(function () { toast(done); return load(); }).catch(fail); };
    $('pdCreate').onclick = function () {
      var when = new Date($('pdCloses').value);
      run(api('/admin/markets', { title: $('pdTitle').value, category: $('pdCat').value, rules: $('pdRules').value, source: $('pdSource').value, closesAt: isNaN(when) ? '' : when.toISOString() }), test() ? 'Proposed. A second administrator approves it.' : 'Market opened');
    };
    if ($('pdSettle')) $('pdSettle').onclick = function () {
      if (!window.confirm('Settle this market as ' + $('pdOutcome').value.toUpperCase() + '? This cannot be undone.')) return;
      run(api('/admin/markets/' + encodeURIComponent($('pdWhich').value) + '/settle', { outcome: $('pdOutcome').value, evidence: $('pdEvidence').value }), test() ? 'Saved. A second administrator confirms it in Compliance.' : 'Settled and paid');
    };
    $('pdHalt').onclick = function () { run(api('/admin/halt', { halted: !S.halted }), S.halted ? 'Trading resumed' : 'Trading paused'); };
    $('pdSuspend').onclick = function () { run(api('/admin/suspend', { email: $('pdEmail').value, suspended: true }), 'Suspended'); };
    $('pdRestore').onclick = function () { run(api('/admin/suspend', { email: $('pdEmail').value, suspended: false }), 'Reinstated'); };
  }

  function showAccount() {
    var k = S.kyc, identity = k.status === 'approved' ? '<div class="nx-hint">Verified.</div>' : k.status === 'pending' ? '<div class="nx-hint">' + esc(k.reason) + '.</div>' :
      (k.reason ? '<div class="nx-hint" style="color:var(--red)">' + esc(k.reason) + '.</div>' : '') +
      '<div class="nx-hint">' + (real() ? 'Your details go to our identity provider.' : 'Simulated check: use made-up details.') + ' Open states: ' + esc(S.states.join(', ') || 'none yet') + '.</div>' +
      input('pdName', 'Full legal name') + input('pdDob', 'Date of birth', 'type="date"') + input('pdAddr', 'Home address') + input('pdState', 'State (two letters)', 'maxlength="2"') + btn('pdVerify', 'Verify identity');
    shell('<div class="pd-two"><div>' + panel('1. Identity', identity) +
      panel(real() ? '2. Risk disclosures' : '2. Risk disclosures (draft)', '<ul class="pd-text" style="white-space:normal;padding-left:18px">' + S.disclosures.map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') + '</ul>' + (S.accepted ? '<div class="nx-hint">Accepted.</div>' : btn('pdAccept', 'I have read and accept'))) + '</div><div>' +
      panel('3. Funds', '<div class="nx-hint">Daily deposit limit: ' + usd(Math.min(S.platformLimit, S.ownLimit === null ? S.platformLimit : S.ownLimit)) + '</div>' +
        input('pdAmount', 'Amount in dollars', 'type="number" min="1" step="0.01"') + btn('pdDeposit', real() ? 'Deposit' : 'Deposit (simulated)') + ' ' + btn('pdWithdraw', 'Request withdrawal', 'btn-ghost')) +
      panel('Protect yourself', (S.excludedUntil && Date.parse(S.excludedUntil) > Date.now() ? '<div class="nx-hint">Excluded until ' + esc(day(S.excludedUntil)) + '</div>' : '') +
        input('pdLimit', 'Lower my daily deposit limit (dollars)', 'type="number" min="1"') + btn('pdSetLimit', 'Set limit', 'btn-ghost') +
        '<div class="field-row single"><div><label class="field-label" for="pdDays">Stop myself trading for</label><select class="field-select field-input" id="pdDays"><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="180">6 months</option><option value="365">1 year</option></select></div></div>' + btn('pdExclude', 'Exclude me', 'btn-ghost')) + '</div></div>');
    if ($('pdVerify')) $('pdVerify').onclick = function () { post('/identity', { name: $('pdName').value, dob: $('pdDob').value, address: $('pdAddr').value, state: $('pdState').value }, 'Details sent').then(function (r) { if (r) external(r.url); }); };
    if ($('pdAccept')) $('pdAccept').onclick = function () { post('/disclosures', { version: S.version }, 'Accepted'); };
    $('pdDeposit').onclick = function () { post('/deposits', { amount: money($('pdAmount').value) }, real() ? 'Payment started. Your balance updates when it is confirmed.' : 'Simulated deposit added').then(function (r) { if (r) external(r.url); }); };
    $('pdWithdraw').onclick = function () { post('/withdrawals', { amount: money($('pdAmount').value) }, 'Withdrawal requested'); };
    $('pdSetLimit').onclick = function () { post('/protection', { ownLimit: money($('pdLimit').value) }, 'Limit set'); };
    $('pdExclude').onclick = function () { if (window.confirm('This cannot be undone before the time is up. Continue?')) post('/protection', { excludeDays: Number($('pdDays').value) }, 'You are excluded'); };
  }

  function showCompliance(c) {
    var r = c.reconciliation;
    var act = function (path, body, label) { return '<button type="button" class="pd-pill" data-post="' + attr(path) + '" data-body="' + attr(JSON.stringify(body)) + '">' + label + '</button> '; };
    var item = function (text, actions) { return '<div class="nx-proposal"><p>' + text + '</p>' + actions + '</div>'; };
    var none = '<div class="nx-hint">Nothing waiting.</div>';
    var both = function (path, extra) { return act(path, Object.assign({ approve: true }, extra), 'Approve') + act(path, { approve: false }, 'Reject'); };
    var go = '';
    if (c.go) {
      go = panel('Real money: ' + (c.go.armed ? 'OPEN' : 'locked'), (c.go.missing.length ? '<div class="nx-hint">Still missing:</div><ul class="pd-text" style="white-space:normal;padding-left:18px">' + c.go.missing.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' :
        '<div class="nx-hint">All settings are in place. The app cannot check your approvals; confirm them yourselves.</div>') +
        (c.go.armed ? act('/admin/arm', { on: false }, 'Switch real money off') : c.go.missing.length ? '' : c.go.proposedByMe ? '<div class="nx-hint">Waiting for a second administrator.</div>' + act('/admin/arm', { on: false }, 'Withdraw request') : act('/admin/arm', { on: true }, c.go.proposed ? 'Confirm and open real money' : 'Request to open real money')) +
        (c.go.providerHolds === null ? '' : '<div class="nx-hint">Provider reports holding ' + usd(c.go.providerHolds) + (c.go.providerHolds === r.bank ? ', which matches.' : ', which does NOT match our records (' + usd(r.bank) + ').') + '</div>'));
    }
    shell(go + '<div class="pd-two"><div>' +
      panel('Markets awaiting a second approval', c.markets.map(function (m) {
        return item('<b>' + esc(m.title) + '</b><br>' + esc(m.rules) + '<br>Source: ' + esc(m.source) + '<br>Closes ' + esc(day(m.closesAt)) + (m.mine ? '<br><i>You proposed this. Another administrator approves.</i>' : '<br><label class="nx-check"><input type="checkbox" class="pd-attest"/> The outcome is public, no one person can control it, and it is not about war, terrorism, assassination, gaming or unlawful activity.</label>'),
          m.mine ? act('/admin/proposals/' + m.id, { approve: false }, 'Withdraw') : both('/admin/proposals/' + m.id, { attest: true }));
      }).join('') || none) +
      panel('Results awaiting a second confirmation', c.settlements.map(function (m) {
        return item('<b>' + esc(m.title) + '</b><br>Proposed: ' + esc(m.outcome.toUpperCase()) + '<br>' + esc(m.evidence), m.mine ? '<i class="nx-hint">Another administrator confirms.</i>' : act('/admin/markets/' + m.id + '/settle', { outcome: m.outcome, evidence: m.evidence }, 'Confirm and pay out'));
      }).join('') || none) +
      panel('Identity reviews', c.identity.map(function (u) { return item(esc(u.email + ' \u00b7 ' + u.state), real() ? act('/admin/identity/' + encodeURIComponent(u.uid), { approve: false }, 'Reject') : both('/admin/identity/' + encodeURIComponent(u.uid))); }).join('') || none) +
      panel('Withdrawals', c.withdrawals.map(function (w) { return item(esc(w.email) + ' \u00b7 ' + usd(w.amount) + (w.status === 'sending' ? ' \u00b7 sending' : ''), w.status === 'sending' ? act('/admin/withdrawals/' + w.id, { approve: true }, 'Retry payout') : both('/admin/withdrawals/' + w.id)); }).join('') || none) + '</div><div>' +
      panel('Funds reconciliation', '<div class="nx-hint" style="color:' + (r.ok ? 'var(--green)' : 'var(--red)') + '"><b>' + (r.ok ? 'Balanced' : 'DOES NOT BALANCE') + '</b></div>' +
        table(['', real() ? 'Amount' : 'Simulated'], [['Money held', usd(r.bank)], ['Customer balances', usd(r.balances)], ['Collateral in open contracts', usd(r.collateral)], ['Withdrawals waiting', usd(r.pending)], ['Fees earned, still held', usd(r.fees)], ['Difference', usd(r.difference)]], '')) +
      panel('Surveillance alerts', c.alerts.map(function (a, i) {
        return item('<b>' + esc(a.type) + '</b><br>' + esc(a.detail) + (a.review ? '<br><i>Reviewed: ' + esc(a.review.note) + '</i>' : ''), a.review ? '' : '<input class="field-input" id="pdNote' + i + '" placeholder="What you checked and decided"/> <button type="button" class="pd-pill" data-review="' + i + '">Save review</button>');
      }).join('') || '<div class="nx-hint">No alerts.</div>') +
      panel('Pause one market', c.live.map(function (m) { return item(esc(m.title) + (m.halted ? ' (paused)' : ''), act('/admin/markets/' + m.id + '/halt', { halted: !m.halted }, m.halted ? 'Resume' : 'Pause')); }).join('') || none) +
      panel('Records', btn('pdExport', 'Download all records', 'btn-ghost')) +
      panel('Before real customers', '<ul class="pd-text" style="white-space:normal;padding-left:18px">' + c.blockers.map(function (b) { return '<li>' + esc(b) + '</li>'; }).join('') + '</ul>') + '</div></div>');
    root.querySelectorAll('[data-post]').forEach(function (b) {
      b.onclick = function () {
        var body = JSON.parse(b.getAttribute('data-body'));
        if (body.attest) { var box = b.parentNode.querySelector('.pd-attest'); body.attest = !!(box && box.checked); }
        post(b.getAttribute('data-post'), body, 'Done');
      };
    });
    root.querySelectorAll('[data-review]').forEach(function (b) {
      var i = b.getAttribute('data-review');
      b.onclick = function () { post('/admin/alerts', { id: c.alerts[i].id, note: $('pdNote' + i).value }, 'Review saved'); };
    });
    $('pdExport').onclick = function () {
      api('/admin/records').then(function (d) {
        var link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' }));
        link.download = 'nexgenpredict-records-' + d.exportedAt.slice(0, 10) + '.json';
        link.click(); URL.revokeObjectURL(link.href);
      }).catch(fail);
    };
  }

  var newKey = ''; // shown once, straight after it is created
  function showRevenue(v) {
    shell('<div class="pd-two"><div>' +
      panel('Trading fees' + (v.real ? '' : ' (not real money)'), '<div class="pd-bal" style="text-align:left"><b>' + usd(v.fees) + '</b>at rate ' + (v.feeBps / 10000) + '</div>' +
        table(['Day', 'Fees'], v.days.map(function (d) { return [esc(d.date), usd(d.fees)]; }), 'No fees yet')) +
      panel('Interest on held cash', v.keepInterest ? '<div class="pd-bal" style="text-align:left"><b>' + usd(v.interest) + '</b>recorded</div>' + input('pdInt', 'Amount received, in dollars', 'type="number" min="0.01" step="0.01"') + input('pdRef', 'Bank statement reference') + btn('pdAddInt', 'Record interest', 'btn-ghost') :
        '<div class="nx-hint">Off. Turn on only if your regulator, bank and customer terms allow you to keep it.</div>') + '</div><div>' +
      panel('Data clients', '<div class="pd-bal" style="text-align:left"><b>' + usd(v.dataMonthly) + '</b>a month in active subscriptions (invoice outside the app)</div>' +
        (newKey ? '<div class="pd-warn">Copy this key now. It is not shown again.<br><code style="overflow-wrap:anywhere">' + esc(newKey) + '</code></div>' : '') +
        table(['Institution', 'Price', 'Calls this month', ''], v.clients.map(function (c) { return [esc(c.name), usd(c.monthlyPrice), c.callsThisMonth, c.active ? '<button type="button" data-revoke="' + attr(c.id) + '">Revoke</button>' : 'Revoked']; }), 'No data clients') +
        input('pdClient', 'Institution name') + input('pdPrice2', 'Monthly price in dollars', 'type="number" min="0" step="0.01"') + btn('pdAddClient', 'Create API key')) + '</div></div>');
    newKey = '';
    if ($('pdAddInt')) $('pdAddInt').onclick = function () { post('/admin/interest', { amount: money($('pdInt').value), reference: $('pdRef').value }, 'Recorded'); };
    $('pdAddClient').onclick = function () {
      api('/admin/data-clients', { name: $('pdClient').value, monthlyPrice: money($('pdPrice2').value) }).then(function (r) { newKey = r.key; return load(); }).catch(fail);
    };
    root.querySelectorAll('[data-revoke]').forEach(function (b) {
      b.onclick = function () { if (window.confirm('Revoke this key?')) post('/admin/data-clients/' + encodeURIComponent(b.getAttribute('data-revoke')) + '/revoke', {}, 'Revoked'); };
    });
  }

  var seq = 0;
  function load() {
    var at = ++seq, want = view;
    var extra = want === 'portfolio' ? api('/portfolio') : want === 'compliance' ? api('/admin/compliance') : want === 'revenue' ? api('/admin/revenue') : want === 'account' ? Promise.resolve(null) :
      want && want !== 'admin' ? api('/markets/' + encodeURIComponent(want)) : api('/markets');
    return Promise.all([api('/status'), extra]).then(function (r) {
      if (at !== seq || !open) return;
      S = r[0];
      if (!S.visible) { tab.style.display = 'none'; return; }
      if (!want) { markets = r[1].markets; showList(); }
      else if (want === 'admin') { markets = r[1].markets; showAdmin(); }
      else if (want === 'portfolio') showPortfolio(r[1]);
      else if (want === 'account') showAccount();
      else if (want === 'compliance') showCompliance(r[1]);
      else if (want === 'revenue') showRevenue(r[1]);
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
    timer = setInterval(function () { if (['admin', 'account', 'compliance', 'revenue'].indexOf(view) < 0 && !document.hidden) load().catch(function () {}); }, 10000);
  };
  var signedIn = window.onSignedIn;
  window.onSignedIn = function (user) { signedIn(user); api('/status').then(function (s) { S = s; tab.style.display = s.visible ? '' : 'none'; }).catch(function () {}); };
})();
