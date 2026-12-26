/* "Home" tab: NexGen Finance features, with the product page underneath. product.html is shown unedited. */
(function () {
  'use strict';
  var SITE = 'https://nexgenfrontierlab.com'; // where the product page's own "/console" and "/pricing" links live
  var FEATURES = [
    ['tabStatements', '&#x1F4C4;', 'Financial Statements', 'Income, balance sheet, cash flow'],
    ['tabAccounting', '&#x1F4D2;', 'Accounting', 'Journals and ledgers'],
    ['tabAudit', '&#x1F50D;', 'Audit', 'Risk assessment and testing'],
    ['tabMarket', '&#x1F4C8;', 'Market Analysis', 'Company and market research'],
    ['tabTrading', '&#x1F4B9;', 'Trading Agent', 'Forecasts, algorithmic and HFT'],
    ['tabAgents', '&#x1F916;', 'Agent Builds', 'Multi-agent analysis'],
    ['tabLive', '&#x1F4B1;', 'Live Trading', 'Orders you approve yourself']
  ];
  var style = document.createElement('style');
  style.textContent =
    '#nxHome{display:none;flex:1;min-width:0;min-height:0;flex-direction:column}' +
    '.main.nx-home-on>*:not(#nxHome){display:none!important}.main.nx-home-on>#nxHome{display:flex}' +
    '.nx-feats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;padding:14px 18px;border-bottom:1px solid var(--b2)}' +
    '.nx-feat{text-align:left;padding:10px 12px;border-radius:12px;border:1px solid var(--b2);background:var(--surface);color:var(--dim);cursor:pointer;font:inherit;font-size:11.5px}' +
    '.nx-feat b{display:block;color:var(--strong);font-size:12.5px;margin-bottom:2px}.nx-feat:hover{border-color:var(--accent)}' +
    '#nxHome iframe{flex:1;min-height:0;width:100%;border:0}' +
    '@media(max-width:900px){.nx-feats{display:flex;overflow-x:auto}.nx-feat{flex:0 0 170px}}';
  document.head.appendChild(style);

  var main = document.querySelector('.main'), tabs = document.getElementById('moduleTabs');
  var home = document.createElement('div');
  home.id = 'nxHome';
  home.innerHTML = '<div class="nx-feats" aria-label="NexGen Finance features"></div>';
  main.appendChild(home);
  var feats = home.firstChild, frame = null;

  var tab = document.createElement('button');
  tab.className = 'module-tab'; tab.id = 'tabHome'; tab.type = 'button'; tab.innerHTML = '&#x1F3E0; Home';
  tabs.insertBefore(tab, tabs.firstChild);

  // Only offer what this person actually has (Live Trading is hidden until switched on).
  function cards() {
    feats.innerHTML = FEATURES.filter(function (f) { var t = document.getElementById(f[0]); return t && t.style.display !== 'none'; })
      .map(function (f) { return '<button type="button" class="nx-feat" data-tab="' + f[0] + '"><b>' + f[1] + ' ' + f[2] + '</b>' + f[3] + '</button>'; }).join('');
  }
  feats.onclick = function (e) {
    var card = e.target.closest('.nx-feat');
    if (card) document.getElementById(card.getAttribute('data-tab')).click();
  };
  new MutationObserver(cards).observe(tabs, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });

  var theme = function () { return document.documentElement.getAttribute('data-theme'); };
  function matchTheme(from, to) {
    var t = from.getAttribute('data-theme');
    if (t && to.getAttribute('data-theme') !== t) to.setAttribute('data-theme', t);
  }
  function wireFrame() {
    var doc = frame.contentDocument;
    if (!doc || !doc.body) return;
    matchTheme(document.documentElement, doc.documentElement);
    new MutationObserver(function () {
      if (doc.documentElement.getAttribute('data-theme') !== theme()) {
        matchTheme(doc.documentElement, document.documentElement);
        try { localStorage.setItem('nx-theme', theme()); } catch (e) {}
      }
    }).observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    // Open the page's outward links in a new tab so they never replace the app.
    doc.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      var href = a.getAttribute('href');
      if (href.charAt(0) === '#') return;
      if (href.charAt(0) === '/') a.setAttribute('href', SITE + href);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
    }, true);
  }
  new MutationObserver(function () { if (frame && frame.contentDocument) matchTheme(document.documentElement, frame.contentDocument.documentElement); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  var leave = function () { main.classList.remove('nx-home-on'); tab.className = 'module-tab'; };
  function show() {
    tabs.querySelectorAll('.module-tab').forEach(function (b) { b.className = 'module-tab'; });
    tab.className = 'module-tab active';
    main.classList.add('nx-home-on');
    cards();
    if (!frame) { // loaded on first view, not for signed-out visitors
      frame = document.createElement('iframe');
      frame.title = 'NexGen by Corverxis: product page';
      frame.onload = wireFrame;
      frame.src = '/product.html';
      home.appendChild(frame);
    }
  }
  tab.onclick = show;
  tabs.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && b !== tab) leave(); });
  var setModule = window.setModule;
  window.setModule = function (mod) { leave(); setModule(mod); };
  var signedIn = window.onSignedIn;
  window.onSignedIn = function (user) { signedIn(user); tab.click(); }; // Home is the first screen
})();
