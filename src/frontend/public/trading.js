/* "Live Trading": market chart, proposals with human approval, limits, kill switch. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var S = null, env = 'paper', symbol = 'QQQ', open = false, timer = null, chart = null, pending = null, epoch = 0;
  var money = function (v) { return v === null || v === undefined || v === '' ? '-' : '$' + Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }); };

  function api(path, body) {
    var go = function () {
      return fetch(API_BASE + '/api/trading' + path, body === undefined ? { credentials: 'include' }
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
  function table(head, rows, empty) {
    if (!rows.length) return '<div class="nx-hint">' + empty + '</div>';
    return '<div style="overflow-x:auto"><table class="fin-table"><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  function field(id, label, value, type) {
    return '<div><label class="field-label" for="' + id + '">' + label + '</label><input class="field-input" id="' + id + '" type="' + (type || 'text') + '" value="' + esc(value === undefined ? '' : String(value)) + '" autocomplete="off"/></div>';
  }
  function panel(title, sub, body) { return '<div class="panel"><div class="panel-title">' + title + '</div><div class="panel-sub">' + sub + '</div>' + body + '</div>'; }
  var btn = function (id, label, cls) { return '<button type="button" class="btn ' + (cls || 'btn-ghost') + '" id="' + id + '">' + label + '</button>'; };
  var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };

  function reload() { return api('/status').then(function (s) { S = s; tab.style.display = s.visible ? '' : 'none'; if (open) render(); }); }

  function render() {
    epoch++; clearInterval(timer); pending = null;
    $('wsTitle').textContent = 'Live Trading';
    $('wsSub').textContent = 'Index ETFs, futures and options through your own broker account. Every order needs your approval.';
    if (!S || !S.visible) { $('wsBody').innerHTML = panel('Not available', 'Trading is switched off.', ''); return; }
    var html = '';
    if (S.allowed) {
      html += '<div class="panel nx-bar"><div>' +
        '<span class="pill ' + (env === 'live' ? 'pill-red' : 'pill-green') + '">' + (env === 'live' ? 'REAL MONEY' : 'PAPER: simulated money') + '</span> ' +
        (S.halted ? '<span class="pill pill-red">TRADING HALTED</span>' : '') + '</div><div style="display:flex;gap:8px;flex-wrap:wrap">' +
        btn('nxPaper', 'Paper') + btn('nxLive', 'Live') +
        btn('nxHalt', S.halted ? 'Resume trading' : 'Kill switch', S.halted ? 'btn-ghost' : 'nx-kill') + '</div>' +
        (S.live ? '' : '<div class="nx-hint" style="width:100%">Live is locked. ' + esc(S.liveBlockers.join('. ')) + '.</div>') + '</div>';
      if (!S.connected[env]) {
        html += S.admin
          ? panel('Broker not connected', 'Add ALPACA_' + env.toUpperCase() + '_KEY_ID and ALPACA_' + env.toUpperCase() + '_SECRET_KEY to the server environment, then redeploy.', '')
          : panel('Connect your Alpaca ' + env + ' account', 'Keys are encrypted on the server and never shown again.',
            '<div class="field-row">' + field('nxKey', 'API key ID', '') + field('nxSecret', 'Secret key', '', 'password') + '</div>' + btn('nxConnect', 'Connect', 'btn-primary'));
      } else {
        html += panel('Market', 'IEX feed: one exchange, not the full US tape. Refreshes every 15 seconds.',
          '<div class="field-row">' + '<div><label class="field-label" for="nxSym">Symbol</label><select class="field-select" id="nxSym">' +
          S.limits.symbols.map(function (x) { return '<option' + (x === symbol ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') +
          '</select></div><div><span class="field-label">Last trade</span><div class="stat-value" id="nxPrice">-</div><div class="nx-hint" id="nxStats"></div></div></div>' +
          '<div style="height:260px"><canvas id="nxChart"></canvas></div>' +
          '<div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">' + btn('nxTest', 'Backtest 20/50 crossover') + '</div><div id="nxBack"></div>') +
          panel('New order', 'Limit orders, valid for the day. Nothing is sent until you approve it.',
          (S.agent ? '<div style="margin-bottom:16px">' + btn('nxAsk', 'Ask the agent for a proposal', 'btn-primary') + '</div>' : '') +
          '<div class="field-row three"><div><label class="field-label" for="nxSide">Side</label><select class="field-select" id="nxSide"><option value="buy">Buy</option><option value="sell">Sell</option></select></div>' +
          field('nxQty', 'Shares', 1, 'number') + field('nxLimit', 'Limit price', '', 'number') + '</div>' + btn('nxReview', 'Review order') + '<div id="nxProposal"></div>') +
          panel('Portfolio', 'From your broker account', '<div id="nxPortfolio" class="nx-hint">Loading&hellip;</div>');
      }
      var L = S.limits;
      html += panel('Risk limits', 'Checked by the server on every order. The agent cannot change them.',
        '<div class="field-row">' + field('nxL1', 'Max order ($)', L.maxOrderUsd, 'number') + field('nxL2', 'Max position per symbol ($)', L.maxPositionUsd, 'number') + '</div>' +
        '<div class="field-row">' + field('nxL3', 'Daily loss limit ($)', L.maxDailyLossUsd, 'number') + field('nxL4', 'Max orders per day', L.maxOrdersPerDay, 'number') + '</div>' +
        '<div class="field-row single">' + field('nxL5', 'Allowed symbols', L.symbols.join(', ')) + '</div>' + btn('nxSave', 'Save limits') +
        (S.admin ? '' : ' ' + btn('nxDisc', 'Disconnect broker')));
    } else {
      html += panel('Request trading access', 'Only for customers who meet the securities requirements for this service.',
        S.requested ? '<div class="nx-hint">Your request is waiting for review.</div>' :
          '<div class="field-row single"><div><label class="field-label" for="nxNote">Your registrations, licences or exemptions</label><textarea class="field-textarea" id="nxNote" maxlength="1000"></textarea></div></div>' +
          '<div class="field-row single"><div><label class="field-label" for="nxWhere">Where you live</label><select class="field-select" id="nxWhere">' + S.jurisdictions.map(function (j) { return '<option>' + esc(j) + '</option>'; }).join('') + '</select></div></div>' +
          '<label class="nx-check"><input type="checkbox" id="nxAttest"/> I confirm this is accurate and that I am legally permitted to use this service.</label><br>' + btn('nxRequest', 'Send request', 'btn-primary'));
    }
    if (S.admin) {
      var st = S.settings, sw = function (id, label, value, server) {
        return '<label class="nx-check"><input type="checkbox" id="' + id + '"' + (value ? ' checked' : '') + '/> ' + label + (server === false ? ' <small>(also off on the server)</small>' : '') + '</label>';
      };
      html += panel('Administrator controls', 'Switching anything off cancels the open orders it covers.',
        sw('nxCust', 'Customer accounts on', st.customersOn, st.customersServerOn) + sw('nxLiveOn', 'Live trading on', st.liveOn, st.liveServerOn) + sw('nxHaltAll', 'Halt ALL trading', st.halted) +
        sw('nxIbkr', 'Interactive Brokers on', st.ibkrOn, st.ibkrServerOn) + sw('nxFut', 'Futures on', st.futuresOn, st.futuresServerOn) + sw('nxOpt', 'Index options on', st.indexOptionsOn, st.indexOptionsServerOn) +
        '<div style="margin-top:10px"><a class="btn btn-ghost" href="' + API_BASE + '/api/trading/admin/records" download="trading-records.json">Export records</a></div>' +
        '<div id="nxUsers" class="nx-hint" style="margin-top:14px">Loading requests&hellip;</div>');
    }
    $('wsBody').innerHTML = html;
    bind();
    document.dispatchEvent(new CustomEvent('nx:trading', { detail: { env: env, status: S } }));
  }

  function act(promise, message) { return promise.then(function (r) { if (r.failed && r.failed.length) toast('Some orders could not be cancelled. Check the broker: ' + r.failed[0]); else if (message) toast(message); return reload(); }).catch(function (e) { fail(e); return reload(); }); }

  function bind() {
    on('nxPaper', function () { env = 'paper'; render(); });
    on('nxLive', function () { if (!S.live) return toast(S.liveBlockers[0]); env = 'live'; render(); });
    on('nxHalt', function () { act(api('/halt', { halted: !S.halted }), S.halted ? 'Trading resumed' : 'Halted. Open orders cancelled; positions were not sold.'); });
    on('nxConnect', function () { act(api('/connect', { env: env, keyId: $('nxKey').value, secretKey: $('nxSecret').value }), 'Broker connected'); });
    on('nxDisc', function () { if (confirm('Disconnect your broker and cancel open orders?')) act(api('/disconnect', {}), 'Disconnected'); });
    on('nxRequest', function () { act(api('/access-request', { note: $('nxNote').value, jurisdiction: $('nxWhere').value, attest: $('nxAttest').checked }), 'Request sent'); });
    on('nxSave', function () {
      act(api('/limits', { env: env, maxOrderUsd: $('nxL1').value, maxPositionUsd: $('nxL2').value, maxDailyLossUsd: $('nxL3').value, maxOrdersPerDay: $('nxL4').value, symbols: $('nxL5').value.split(',') }), 'Limits saved');
    });
    ['nxCust:customersOn', 'nxLiveOn:liveOn', 'nxHaltAll:halted', 'nxIbkr:ibkrOn', 'nxFut:futuresOn', 'nxOpt:indexOptionsOn'].forEach(function (pair) {
      var p = pair.split(':'), el = $(p[0]);
      if (el) el.onchange = function () { var body = {}; body[p[1]] = el.checked; act(api('/admin/settings', body), 'Saved'); };
    });
    if (S.admin) loadUsers();
    if ($('nxSym')) {
      if (S.limits.symbols.indexOf(symbol) === -1) symbol = $('nxSym').value;
      $('nxSym').onchange = function () { symbol = this.value; render(); };
      on('nxAsk', function () { order({ source: 'agent' }); });
      on('nxReview', function () { order({ side: $('nxSide').value, qty: Number($('nxQty').value), limitPrice: Number($('nxLimit').value) }); });
      on('nxTest', backtest);
      loadMarket(); loadPortfolio();
      timer = setInterval(function () {
        if (!open || !$('nxChart')) return clearInterval(timer);
        if (!document.hidden) { loadMarket(); loadPortfolio(); }
      }, 15000);
    }
  }

  function loadMarket() {
    var at = epoch;
    api('/market?env=' + env + '&symbol=' + symbol).then(function (m) {
      if (at !== epoch) return;
      var i = m.indicators;
      $('nxPrice').textContent = money(m.price);
      $('nxStats').textContent = 'as of ' + new Date(m.time).toLocaleString() + ' · RSI ' + i.rsi14 + ' · 20-day ' + i.change20dPct + '%';
      if (!$('nxLimit').value) $('nxLimit').value = m.price;
      if (!window.Chart) return;
      var css = getComputedStyle(document.documentElement), color = function (v) { return css.getPropertyValue(v).trim(); };
      var line = function (label, data, c) { return { label: label, data: data.slice(-120), borderColor: c, borderWidth: 1.6, pointRadius: 0, tension: 0.15 }; };
      if (chart) chart.destroy();
      chart = new Chart($('nxChart'), {
        type: 'line',
        data: { labels: m.dates.slice(-120), datasets: [line(m.symbol, m.closes, color('--accent')), line('20-day average', m.sma20, color('--amber')), line('50-day average', m.sma50, color('--violet'))] },
        options: { animation: false, maintainAspectRatio: false, plugins: { legend: { labels: { color: color('--dim') } } }, scales: { x: { ticks: { color: color('--muted'), maxTicksLimit: 8 } }, y: { ticks: { color: color('--muted') } } } }
      });
    }).catch(function (e) { if (at === epoch) $('nxStats').textContent = e.message; });
  }
  function loadPortfolio() {
    var at = epoch;
    api('/portfolio?env=' + env).then(function (p) {
      if (at !== epoch) return;
      $('nxPortfolio').innerHTML = '<div style="margin-bottom:10px">Equity ' + money(p.equity) + ' · Today ' + money(p.equity - p.lastEquity) + ' · Market ' + (p.marketOpen ? 'open' : 'closed') + '</div>' +
        table(['Symbol', 'Shares', 'Value', 'Unrealized P/L'], p.positions.map(function (x) { return [x.symbol, x.qty, money(x.value), money(x.pl)]; }), 'No positions.') +
        '<div class="field-label" style="margin-top:14px">Recent orders</div>' +
        table(['Symbol', 'Side', 'Shares', 'Limit', 'Status'], p.orders.map(function (x) { return [x.symbol, x.side, x.qty, money(x.limit), x.status]; }), 'No orders yet.');
    }).catch(function (e) { if (at === epoch) $('nxPortfolio').textContent = e.message; });
  }
  function order(extra) {
    var at = epoch, box = $('nxProposal');
    box.innerHTML = '<div class="nx-hint">Checking&hellip;</div>';
    var body = { env: env, symbol: symbol }; Object.keys(extra).forEach(function (k) { body[k] = extra[k]; });
    api('/proposals', body).then(function (r) {
      if (at !== epoch) return;
      if (r.hold) { box.innerHTML = '<div class="nx-proposal"><b>Agent suggests no trade.</b><p>' + esc(r.hold) + '</p></div>'; return; }
      var p = pending = r.proposal;
      box.innerHTML = '<div class="nx-proposal"><b>' + esc((p.env === 'live' ? 'REAL MONEY: ' : 'Paper: ') + p.side.toUpperCase() + ' ' + p.qty + ' ' + p.symbol + ' @ ' + money(p.limitPrice)) + '</b>' +
        '<p>Value ' + money(p.qty * p.limitPrice) + '</p>' + (p.rationale ? '<p>' + esc(p.rationale) + '</p>' : '') +
        (p.failures.length ? '<p style="color:var(--red)">Blocked by risk limits: ' + esc(p.failures.join('. ')) + '</p>' :
          (p.env === 'live' ? '<input class="field-input" id="nxConfirm" placeholder="Type LIVE to confirm" autocomplete="off" style="margin-bottom:10px"/>' : '') + btn('nxApprove', 'Approve and send', 'btn-primary')) + '</div>';
      on('nxApprove', function () {
        var button = $('nxApprove'); button.disabled = true;
        api('/proposals/' + p.id + '/approve', { confirm: $('nxConfirm') ? $('nxConfirm').value : '' }).then(function (x) {
          box.innerHTML = '<div class="nx-proposal">Sent to the broker: ' + esc(x.brokerStatus) + '</div>'; loadPortfolio();
        }).catch(function (e) { button.disabled = false; fail(e); });
      });
    }).catch(function (e) { if (at === epoch) box.innerHTML = '<div class="nx-proposal" style="color:var(--red)">' + esc(e.message) + '</div>'; });
  }
  function backtest() {
    var at = epoch;
    $('nxBack').innerHTML = '<div class="nx-hint">Running&hellip;</div>';
    api('/backtest?env=' + env + '&symbol=' + symbol).then(function (b) {
      if (at !== epoch) return;
      $('nxBack').innerHTML = table(['Period', 'Strategy', 'Buy and hold', 'Max drawdown', 'Trades', 'Win rate'],
        [[b.from + ' to ' + b.to, b.returnPct + '%', b.buyHoldPct + '%', b.maxDrawdownPct + '%', b.trades, b.winRatePct === null ? '-' : b.winRatePct + '%']], '') +
        '<div class="nx-hint">Past results do not predict future returns. Includes 0.05% slippage, no taxes.</div>';
    }).catch(function (e) { if (at === epoch) $('nxBack').textContent = e.message; });
  }
  function loadUsers() {
    var at = epoch;
    api('/admin/users').then(function (r) {
      if (at !== epoch) return;
      var box = $('nxUsers');
      box.innerHTML = r.users.length ? r.users.map(function (u, i) {
        return '<div class="nx-proposal"><b>' + esc(u.email + ' (' + u.provider + ')') + '</b><p>' + esc(u.note) + '</p><p>' + esc((u.jurisdiction || 'no location') + (u.expiresAt ? ' · review due ' + u.expiresAt.slice(0, 10) : '')) + '</p>' +
          '<label class="nx-check"><input type="checkbox" data-u="' + i + '" data-k="approved"' + (u.approved ? ' checked' : '') + '/> Approved (paper)</label>' +
          '<label class="nx-check"><input type="checkbox" data-u="' + i + '" data-k="liveApproved"' + (u.liveApproved ? ' checked' : '') + '/> Approved (live)</label>' +
          [['etf', 'IBKR ETFs'], ['future', 'Futures'], ['index_option', 'Index options']].map(function (x) {
            return '<label class="nx-check"><input type="checkbox" data-u="' + i + '" data-p="' + x[0] + '"' + (u.products[x[0]] ? ' checked' : '') + '/> ' + x[1] + '</label>';
          }).join('') + '</div>';
      }).join('') : 'No access requests.';
      box.onchange = function (e) {
        var u = r.users[e.target.getAttribute('data-u')];
        var product = e.target.getAttribute('data-p');
        if (product) u.products[product] = e.target.checked; else u[e.target.getAttribute('data-k')] = e.target.checked;
        act(api('/admin/approve', { userId: u.id, approved: u.approved, liveApproved: u.liveApproved, products: u.products }), 'Saved');
      };
    }).catch(fail);
  }

  window.nxTrade = { api: api, reload: reload, table: table, panel: panel, money: money };

  var tab = document.createElement('button');
  tab.className = 'module-tab'; tab.id = 'tabLive'; tab.type = 'button'; tab.innerHTML = '&#x1F4C8; Live Trading'; tab.style.display = 'none';
  $('moduleTabs').appendChild(tab);
  var leave = function () { open = false; epoch++; clearInterval(timer); $('sidebar').style.display = ''; };
  var originalSetModule = window.setModule;
  window.setModule = function (mod) { leave(); tab.className = 'module-tab'; originalSetModule(mod); };
  $('moduleTabs').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && b !== tab) { leave(); tab.className = 'module-tab'; } });
  tab.onclick = function () {
    open = true;
    document.querySelectorAll('.module-tab').forEach(function (b) { b.className = 'module-tab'; });
    document.querySelectorAll('.sidebar .sb-section').forEach(function (b) { b.style.display = 'none'; });
    tab.className = 'module-tab active';
    $('sidebar').style.display = 'none';
    reload().catch(fail);
  };
  var originalSignedIn = window.onSignedIn;
  window.onSignedIn = function (user) { originalSignedIn(user); api('/status').then(function (s) { S = s; tab.style.display = s.visible ? '' : 'none'; }).catch(function () {}); };
})();
