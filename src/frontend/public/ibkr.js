/* Adds risk disclosures and the Interactive Brokers order ticket to the Live Trading tab. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var T = window.nxTrade, run = 0;
  var NAMES = { etf: 'Index ETF', future: 'Index future', index_option: 'Index option' };
  var SYMBOLS = { etf: ['SPY', 'QQQ', 'DIA', 'IWM'], future: ['MES', 'MNQ', 'MYM', 'M2K', 'ES', 'NQ', 'YM', 'RTY'], index_option: ['XSP', 'DJX', 'SPX', 'NDX', 'RUT'] };
  var LIMITS = [['maxOrderUsd', 'ETF: max order ($)'], ['maxPositionUsd', 'ETF: max position ($)'], ['maxContracts', 'Max contracts'], ['maxNotionalUsd', 'Futures: max exposure ($)'],
    ['maxMarginPct', 'Futures: max margin (% of equity)'], ['maxPremiumUsd', 'Options: max premium per order ($)'], ['maxPremiumAtRiskUsd', 'Options: max premium at risk ($)'], ['maxDailyLossUsd', 'Daily loss limit ($)'], ['maxOrdersPerDay', 'Max orders per day']];
  var btn = function (id, label, cls) { return '<button type="button" class="btn ' + (cls || 'btn-ghost') + '" id="' + id + '">' + label + '</button>'; };
  var opts = function (list, chosen) { return list.map(function (o) { var v = o.value !== undefined ? o.value : o, l = o.label !== undefined ? o.label : o; return '<option value="' + esc(String(v)) + '"' + (String(v) === String(chosen) ? ' selected' : '') + '>' + esc(String(l)) + '</option>'; }).join(''); };
  var select = function (id, label) { return '<div id="' + id + 'Box"><label class="field-label" for="' + id + '">' + label + '</label><select class="field-select" id="' + id + '"></select></div>'; };
  var input = function (id, label, value) { return '<div><label class="field-label" for="' + id + '">' + label + '</label><input class="field-input" type="number" step="any" id="' + id + '" value="' + esc(String(value)) + '"/></div>'; };
  function add(html) { $('wsBody').insertAdjacentHTML('beforeend', html); }
  var fail = function (e) { toast(e.message); };

  var back = new URLSearchParams(location.search).get('ibkr');
  if (back) {
    history.replaceState(null, '', location.pathname);
    setTimeout(function () { toast(back === 'connected' ? 'Interactive Brokers connected. Open Live Trading.' : 'Interactive Brokers was not connected. Try again.'); }, 1200);
  }

  document.addEventListener('nx:trading', function (ev) {
    var at = ++run, env = ev.detail.env, S = ev.detail.status;
    var box = document.createElement('div'); box.id = 'nxExtra'; $('wsBody').appendChild(box);
    var alive = function () { return at === run && box.isConnected; };
    T.api('/disclosures').then(function (r) {
      if (!alive()) return;
      var pending = r.documents.filter(function (d) { return !d.acceptedAt; });
      if (pending.length) {
        box.insertAdjacentHTML('beforebegin', T.panel('Risk disclosures', 'Accept each one before trading that product.', pending.map(function (d, i) {
          return '<div class="nx-proposal"><b>' + esc(d.title) + '</b><p>' + esc(d.text) + '</p>' + btn('nxAck' + i, 'I have read and accept') + '</div>';
        }).join('')));
        pending.forEach(function (d, i) {
          $('nxAck' + i).onclick = function () { T.api('/disclosures/accept', { id: d.id, version: d.version, accept: true }).then(T.reload).catch(fail); };
        });
      }
      if (S.ibkr && S.allowed) return T.api('/ibkr/status').then(function (s) { if (alive() && s.enabled) ticket(s, env, alive); });
    }).catch(fail);
  });

  function ticket(s, env, alive) {
    var products = Object.keys(NAMES).filter(function (p) { return s.products[p]; });
    if (!products.length) return;
    if (!s.connected[env]) {
      add(T.panel('Interactive Brokers (' + env + ')', s.admin ? 'Add IBKR_' + env.toUpperCase() + '_ACCESS_TOKEN and _ACCESS_SECRET to the server environment.' : 'You sign in at Interactive Brokers. We never see your password.',
        s.admin ? '' : btn('ibConnect', 'Connect Interactive Brokers', 'btn-primary')));
      if ($('ibConnect')) $('ibConnect').onclick = function () { T.api('/ibkr/connect', { env: env }).then(function (r) { location.href = r.url; }).catch(fail); };
    } else {
      add(T.panel('Interactive Brokers order', (env === 'live' ? 'REAL MONEY. ' : 'Paper. ') + 'Buy to open and sell to close only. Limit orders for the day.',
        '<div class="field-row three">' + select('ibProduct', 'Product') + select('ibRoot', 'Symbol') + select('ibMonth', 'Month') + '</div>' +
        '<div class="field-row three">' + select('ibRight', 'Call or put') + select('ibStrike', 'Strike') + select('ibContract', 'Contract') + '</div>' +
        '<div class="field-row three">' + select('ibSide', 'Side') + input('ibQty', 'Quantity', 1) + input('ibPrice', 'Limit price', '') + '</div>' +
        btn('ibReview', 'Review order') + '<div id="ibOut"></div>') +
        T.panel('Interactive Brokers positions', 'From your broker account', '<div id="ibPortfolio" class="nx-hint">Loading&hellip;</div>'));
      wire(products, env, alive);
    }
    var L = s.limits;
    add(T.panel('Interactive Brokers limits', 'Checked by the server on every order.',
      '<div class="field-row three">' + LIMITS.map(function (x) { return input('ib_' + x[0], x[1], L[x[0]]); }).join('') + '</div>' + btn('ibSave', 'Save limits')));
    $('ibSave').onclick = function () {
      var body = { futures: L.futures, indexes: L.indexes, etfs: L.etfs };
      LIMITS.forEach(function (x) { body[x[0]] = $('ib_' + x[0]).value; });
      T.api('/ibkr/limits', body).then(function () { toast('Limits saved'); }).catch(fail);
    };
  }

  function wire(products, env, alive) {
    var step = 0;
    var out = $('ibOut');
    $('ibProduct').innerHTML = opts(products.map(function (p) { return { value: p, label: NAMES[p] }; }));
    $('ibSide').innerHTML = opts([{ value: 'buy', label: 'Buy to open' }, { value: 'sell', label: 'Sell to close' }]);
    $('ibRight').innerHTML = opts([{ value: 'C', label: 'Call' }, { value: 'P', label: 'Put' }]);
    var option = function () { return $('ibProduct').value === 'index_option'; };
    var query = function () {
      var q = 'env=' + env + '&product=' + $('ibProduct').value + '&root=' + $('ibRoot').value;
      return option() ? q + '&month=' + $('ibMonth').value + '&right=' + $('ibRight').value + '&strike=' + $('ibStrike').value : q;
    };
    // Each change reloads everything below it; answers to older changes are ignored.
    function refresh(from) {
      var mine = ++step;
      if (from <= 0) $('ibRoot').innerHTML = opts(SYMBOLS[$('ibProduct').value]);
      if (from <= 1) $('ibMonth').innerHTML = '';
      if (from <= 2) $('ibStrike').innerHTML = '';
      $('ibContract').innerHTML = ''; out.innerHTML = '';
      ['ibMonth', 'ibRight', 'ibStrike'].forEach(function (id) { $(id + 'Box').style.display = option() ? '' : 'none'; });
      T.api('/ibkr/contracts?' + query()).then(function (r) {
        if (!alive() || mine !== step) return;
        if (r.months && !$('ibMonth').options.length) $('ibMonth').innerHTML = opts([{ value: '', label: 'Choose' }].concat(r.months));
        if (r.strikes && !$('ibStrike').options.length) $('ibStrike').innerHTML = opts([{ value: '', label: 'Choose' }].concat(r.strikes));
        if (r.contracts) $('ibContract').innerHTML = opts(r.contracts.map(function (c) { return { value: c.conid, label: c.label }; }));
      }).catch(function (e) { if (alive() && mine === step) out.innerHTML = '<div class="nx-proposal">' + esc(e.message) + '</div>'; });
    }
    $('ibProduct').onchange = function () { refresh(0); };
    $('ibRoot').onchange = function () { refresh(1); };
    $('ibMonth').onchange = function () { refresh(2); };
    $('ibRight').onchange = function () { refresh(2); };
    $('ibStrike').onchange = function () { refresh(3); };
    refresh(0);

    function portfolio() {
      T.api('/ibkr/portfolio?env=' + env).then(function (p) {
        if (!alive()) return;
        $('ibPortfolio').innerHTML = '<div style="margin-bottom:10px">Equity ' + T.money(p.account.equity) + ' · Today ' + T.money(p.account.dailyPnl) + '</div>' +
          T.table(['Contract', 'Qty', 'Value', 'Unrealized P/L'], p.positions.map(function (x) { return [x.label, x.qty, T.money(x.value), T.money(x.pl)]; }), 'No positions.') +
          T.table(['Order', 'Side', 'Remaining', 'Price', 'Status'], p.orders.map(function (x) { return [x.root, x.side, x.remaining, T.money(x.price), x.status]; }), 'No orders.');
      }).catch(function (e) { if (alive()) $('ibPortfolio').textContent = e.message; });
    }
    portfolio();

    function answered(p, x) {
      if (x.warning) {
        out.innerHTML = '<div class="nx-proposal"><b>Interactive Brokers warning. The order has not been sent.</b><p>' + x.warning.map(esc).join('<br>') + '</p>' + btn('ibYes', 'Accept warning and send', 'btn-primary') + ' ' + btn('ibNo', 'Cancel order') + '</div>';
        var send = function (ok) { $('ibYes').disabled = $('ibNo').disabled = true; T.api('/ibkr/proposals/' + p.id + '/reply', { confirmed: ok }).then(function (y) { answered(p, y); }).catch(function (e) { out.innerHTML = '<div class="nx-proposal">' + esc(e.message) + '</div>'; }); };
        $('ibYes').onclick = function () { send(true); };
        $('ibNo').onclick = function () { send(false); };
        return;
      }
      out.innerHTML = '<div class="nx-proposal">' + esc(x.cancelled ? 'Order cancelled.' : 'Sent to the broker: ' + x.brokerStatus) + '</div>';
      portfolio();
    }

    $('ibReview').onclick = function () {
      out.innerHTML = '<div class="nx-hint">Checking&hellip;</div>';
      T.api('/ibkr/proposals', {
        env: env, product: $('ibProduct').value, root: $('ibRoot').value, month: $('ibMonth').value, right: $('ibRight').value, strike: $('ibStrike').value,
        conid: Number($('ibContract').value), side: $('ibSide').value, qty: Number($('ibQty').value), limitPrice: Number($('ibPrice').value)
      }).then(function (r) {
        if (!alive()) return;
        var p = r.proposal, q = p.quote, value = p.qty * p.limitPrice * p.multiplier;
        out.innerHTML = '<div class="nx-proposal"><b>' + esc((p.env === 'live' ? 'REAL MONEY: ' : 'Paper: ') + p.side.toUpperCase() + ' ' + p.qty + ' × ' + p.label + ' @ ' + p.limitPrice) + '</b>' +
          '<p>Bid ' + esc(String(q.bid)) + ' · Ask ' + esc(String(q.ask)) + ' · ' + (p.product === 'index_option' ? 'Premium ' : 'Contract value ') + T.money(value) +
          (p.preview.margin ? ' · Margin change ' + esc(String(p.preview.margin)) : '') + (p.preview.commission ? ' · Commission ' + esc(String(p.preview.commission)) : '') + '</p>' +
          (p.preview.warning ? '<p>' + esc(p.preview.warning) + '</p>' : '') +
          (p.failures.length ? '<p style="color:var(--red)">Blocked: ' + esc(p.failures.join('. ')) + '</p>' :
            (p.env === 'live' ? '<input class="field-input" id="ibConfirm" placeholder="Type LIVE to confirm" autocomplete="off" style="margin-bottom:10px"/>' : '') + btn('ibApprove', 'Approve and send', 'btn-primary')) + '</div>';
        if ($('ibApprove')) $('ibApprove').onclick = function () {
          var b = $('ibApprove'); b.disabled = true;
          T.api('/ibkr/proposals/' + p.id + '/approve', { confirm: $('ibConfirm') ? $('ibConfirm').value : '' }).then(function (x) { answered(p, x); }).catch(function (e) { b.disabled = false; fail(e); });
        };
      }).catch(function (e) { if (alive()) out.innerHTML = '<div class="nx-proposal" style="color:var(--red)">' + esc(e.message) + '</div>'; });
    };
  }
})();
