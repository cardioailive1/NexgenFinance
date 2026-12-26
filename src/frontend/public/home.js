/* "Home" tab: what NexGen Finance does, with a shortcut into every tool. */
(function () {
  'use strict';
  var svg = function (d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var ICONS = {
    statements: svg('<path d="M6 3h9l4 4v14H5V3z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>'),
    accounting: svg('<path d="M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2zM4 19a2 2 0 0 1 2-2h13M9 8h6"/>'),
    audit: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
    market: svg('<path d="M4 4v16h16"/><path d="M8 15l3-4 3 2 5-6"/>'),
    trading: svg('<path d="M7 4v3M7 17v3M17 3v4M17 15v5"/><rect x="5" y="7" width="4" height="10" rx="1"/><rect x="15" y="7" width="4" height="8" rx="1"/>'),
    agents: svg('<circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="18" r="2.2"/><circle cx="19" cy="18" r="2.2"/><path d="M11 7L6 16M13 7l5 9M7.5 18h9"/>'),
    live: svg('<path d="M3 12h4l3-8 4 16 3-8h4"/>')
  };
  // [tab id, icon, title, what it does, [[report key, label]...], action label]
  var TOOLS = [
    ['tabStatements', 'statements', 'Financial Statements', 'Turn your figures and records into formatted statements.',
      [['income', 'Income statement'], ['balance', 'Balance sheet'], ['cashflow', 'Cash flow'], ['equity', 'Equity'], ['annual', 'Annual report']]],
    ['tabAccounting', 'accounting', 'Accounting', 'Prepare the day-to-day and month-end work.',
      [['journal', 'Journal entries'], ['ledger', 'General ledger'], ['reconcile', 'Bank reconciliation'], ['depreciation', 'Depreciation'], ['payroll', 'Payroll'], ['tax', 'Tax provision']]],
    ['tabAudit', 'audit', 'Audit', 'Plan, test and document an audit.',
      [['riskassess', 'Risk assessment'], ['controls', 'Internal controls'], ['substantive', 'Testing plan'], ['findings', 'Findings'], ['opinion', 'Opinion draft'], ['compliance', 'Checklist']]],
    ['tabMarket', 'market', 'Market Analysis', 'Value companies and compare them with their peers.',
      [['company', 'Valuation'], ['ratio', 'Ratios'], ['competitor', 'Benchmarking'], ['sector', 'Sector report'], ['investment', 'Investment memo'], ['forecast', 'Forecast']]]
  ];
  var STEPS = [
    ['Bring your records', 'Type the details, or attach up to 5 PDF, Word, Excel, PowerPoint or CSV files.'],
    ['NexGen does the work', 'Choose a report, or give the agent team a question to work through.'],
    ['Review it', 'Read the draft and check the figures against your sources.'],
    ['Share it', 'Download as PDF, Excel (opens in Google Sheets), Word or PowerPoint.']
  ];
  // [agent team key, icon, name, what it covers]
  var AGENTS = [
    ['financial', 'statements', 'Financial Analysis Agent', 'Profitability, liquidity, cash flow and accounting treatment'],
    ['market', 'market', 'Market Analysis Agent', 'Market size, competitors, valuation and growth drivers'],
    ['trading', 'trading', 'Trading Analysis Agent', 'Trends, key levels, scenarios and risk limits']
  ];
  var TRADING_CHIPS = [['equityforecast', 'Equity and index'], ['fxoutlook', 'Currencies'], ['commodity', 'Commodities'], ['tradesetup', 'Trade setup'], ['algostrategy', 'Algorithmic'], ['hftstrategy', 'High-frequency']];
  var LINKS = [
    ['https://nexgenaiconsole.com/console', 'NexGen AI Console', 'nexgenaiconsole.com/console'],
    ['https://nexgenaiconsole.com/product', 'NexGen Product', 'nexgenaiconsole.com/product'],
    ['https://www.corverxis.com', 'Corverxis Technologies', 'www.corverxis.com']
  ];

  // Rotating hexagon with the four agent steps around it, numbered clockwise.
  var STEP_AGENTS = [['Research Agent', 'left:0;top:12%'], ['Analysis Agent', 'right:0;top:28%'], ['Action Agent', 'right:2%;bottom:12%'], ['Quality Agent', 'left:0;bottom:26%']];
  function orb() {
    var pts = [[200, 28], [349, 114], [349, 286], [200, 372], [51, 286], [51, 114]];
    return '<div class="hm-orb"><div class="hm-float"><svg viewBox="0 0 400 400" aria-hidden="true">' +
      '<defs><radialGradient id="hmGlow"><stop offset="0" stop-color="#04D1FE" stop-opacity=".35"/><stop offset="1" stop-color="#04D1FE" stop-opacity="0"/></radialGradient></defs>' +
      '<circle cx="200" cy="200" r="190" fill="url(#hmGlow)"/><g class="hm-spin" fill="none" stroke-linejoin="round">' +
      '<polygon points="200,28 349,114 349,286 200,372 51,286 51,114" stroke="#04D1FE" stroke-width="3.5" fill="rgba(4,209,254,.05)"/>' +
      '<polygon points="200,92 294,146 294,254 200,308 106,254 106,146" stroke="#068FAF" stroke-width="2.5" fill="rgba(4,209,254,.06)"/>' +
      '<path d="M200 28V92M349 114L294 146M349 286L294 254M200 372V308M51 286L106 254M51 114L106 146" stroke="#598DA3" stroke-width="1.3" opacity=".8"/>' +
      pts.map(function (p) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="7" fill="#04D1FE"/>'; }).join('') + '</g>' +
      '<polygon points="200,150 248,177 248,223 200,250 152,223 152,177" fill="none" stroke="#598DA3" stroke-width="2.5"/>' +
      '<circle cx="200" cy="200" r="34" fill="#04D1FE"/><circle cx="200" cy="200" r="14" fill="#021830"/></svg></div>' +
      STEP_AGENTS.map(function (a, i) {
        return '<button type="button" class="hm-node" style="' + a[1] + ';animation-delay:' + (i * 2) + 's" data-tab="tabAgents"><i>' + (i + 1) + '</i>' + a[0] + '</button>';
      }).join('') + '</div>';
  }

  var style = document.createElement('style');
  style.textContent = [
    '#nxHome{display:none;flex:1;min-width:0;min-height:0;overflow-y:auto;background:radial-gradient(900px 420px at 85% -80px,var(--a2),transparent 70%),linear-gradient(var(--grid) 1px,transparent 1px) 0 0/44px 44px,linear-gradient(90deg,var(--grid) 1px,transparent 1px) 0 0/44px 44px,var(--bg)}',
    '.main.nx-home-on>*:not(#nxHome){display:none!important}.main.nx-home-on>#nxHome{display:block}',
    '.hm{max-width:1180px;margin:0 auto;padding:56px 28px 40px}',
    '.hm h1,.hm h2,.hm h3{font-family:var(--display);color:var(--strong);letter-spacing:-.02em}',
    '.hm-hero{display:grid;grid-template-columns:1.2fr .8fr;gap:48px;align-items:center}',
    '.hm-eyebrow{font-size:11.5px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}',
    '.hm h1{font-size:clamp(34px,4.6vw,56px);line-height:1.06;margin:16px 0 18px}',
    '.hm h1 span{color:var(--accent)}',
    '.hm-sub{font-size:17px;line-height:1.65;color:var(--dim);max-width:560px}',
    '.hm-cta{display:flex;flex-wrap:wrap;gap:12px;margin-top:28px}',
    '.hm-btn{padding:13px 22px;border-radius:12px;font:inherit;font-weight:700;font-size:14px;cursor:pointer;border:1px solid var(--b2);background:var(--surface);color:var(--strong);transition:transform .15s,box-shadow .2s,border-color .2s}',
    '.hm-btn:hover{transform:translateY(-2px);border-color:var(--accent)}',
    '.hm-btn.p{background:var(--grad);border-color:transparent;color:#021830;box-shadow:var(--glow)}',
    '.hm-card,.hm-step{background:var(--surface);border:1px solid var(--b);border-radius:18px;box-shadow:var(--shadow)}',
    '.hm-agent{display:flex;gap:14px;align-items:center;width:100%;text-align:left;font:inherit;padding:12px;margin-bottom:10px;border-radius:14px;border:1px solid var(--b2);background:transparent;cursor:pointer;transition:border-color .2s,transform .15s}',
    '.hm-agent:hover{border-color:var(--accent);transform:translateX(3px)}',
    '.hm-agent i{flex:none;width:40px;height:40px;border-radius:11px;display:grid;place-items:center;background:var(--grad);color:#021830}.hm-agent i svg{width:21px;height:21px}',
    '.hm-agent b{display:block;color:var(--strong);font-size:14px}.hm-agent span{display:block;font-size:12.5px;line-height:1.45;color:var(--muted)}',
    '.hm-agent u{margin-left:auto;text-decoration:none;color:var(--accent);font-weight:800}',
    '.hm-three{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:22px}.hm-three .hm-agent{margin:0;background:var(--surface);box-shadow:var(--shadow)}',
    '.hm-orb{position:relative;width:100%;max-width:440px;aspect-ratio:1;margin:0 auto}.hm-orb svg{width:100%;height:100%;overflow:visible}',
    '.hm-float{width:100%;height:100%;animation:hmFloat 7s ease-in-out infinite}@keyframes hmFloat{50%{transform:translateY(-12px)}}',
    '.hm-spin{transform-origin:200px 200px;animation:hmSpin 24s linear infinite}@keyframes hmSpin{to{transform:rotate(360deg)}}',
    '.hm-node{position:absolute;display:flex;gap:8px;align-items:center;padding:8px 13px 8px 8px;border-radius:12px;font:inherit;font-size:12.5px;font-weight:700;color:var(--strong);background:var(--surface);border:1px solid var(--b2);box-shadow:var(--shadow);cursor:pointer;white-space:nowrap;animation:hmTurn 8s ease-in-out infinite}',
    '.hm-node i{width:22px;height:22px;border-radius:7px;display:grid;place-items:center;font-style:normal;font-size:11px;background:var(--grad);color:#021830}',
    '.hm-node:hover{border-color:var(--accent)}',
    '@keyframes hmTurn{0%,25%,100%{border-color:var(--b2);transform:none}8%,17%{border-color:var(--accent);transform:scale(1.08);box-shadow:var(--glow)}}',
    '.hm-two,.hm-links{display:grid;grid-template-columns:repeat(2,1fr);gap:16px;margin-top:22px}',
    '.hm-links,.hm-two{grid-template-columns:repeat(3,1fr)}',
    '@media(max-width:1000px){.hm-two{grid-template-columns:1fr}}',
    '.hm-link{display:block;padding:18px 20px;text-decoration:none;background:var(--surface);border:1px solid var(--b);border-radius:16px;box-shadow:var(--shadow);transition:border-color .2s,transform .15s}',
    '.hm-link:hover{border-color:var(--accent);transform:translateY(-2px)}',
    '.hm-link b{display:block;color:var(--strong);font-size:15px}.hm-link span{display:block;margin-top:4px;font-size:12.5px;color:var(--accent);overflow-wrap:anywhere}',
    '.hm-off{margin-top:auto;font-size:12.5px;color:var(--muted)}',
    '.hm h2{font-size:26px;margin:64px 0 6px}.hm-lead{color:var(--muted);margin-bottom:22px}',
    '.hm-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:16px}',
    '.hm-card{padding:22px;display:flex;flex-direction:column;transition:transform .2s,border-color .2s}',
    '.hm-card:hover{transform:translateY(-3px);border-color:var(--b3)}',
    '.hm-ico{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;background:var(--a2);border:1px solid var(--b2);color:var(--accent);margin-bottom:14px}.hm-ico svg{width:22px;height:22px}',
    '.hm-card h3{font-size:17px;margin-bottom:6px}.hm-card p{color:var(--dim);font-size:13.5px;line-height:1.55;margin-bottom:14px}',
    '.hm-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:18px}',
    '.hm-chip{font:inherit;font-size:11.5px;padding:5px 10px;border-radius:99px;border:1px solid var(--b2);background:transparent;color:var(--dim)}',
    'button.hm-chip{cursor:pointer}button.hm-chip:hover{border-color:var(--accent);color:var(--accent)}',
    '.hm-open{margin-top:auto;align-self:flex-start;background:none;border:0;padding:0;font:inherit;font-weight:700;font-size:13px;color:var(--accent);cursor:pointer}',
    '.hm-steps{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:22px}',
    '.hm-step{padding:20px}.hm-step em{font-style:normal;font-family:var(--mono);font-size:12px;color:var(--accent)}',
    '.hm-step b{display:block;color:var(--strong);margin:8px 0 6px}.hm-step p{font-size:13px;line-height:1.55;color:var(--dim)}',
    '.hm-note{margin-top:40px;padding-top:20px;border-top:1px solid var(--b);font-size:12.5px;line-height:1.6;color:var(--muted)}',
    '@media(max-width:1100px){.hm-steps{grid-template-columns:repeat(2,1fr)}}',
    '@media(max-width:900px){.hm-hero{grid-template-columns:1fr}.hm{padding:32px 16px}}',
    '@media(max-width:900px){.hm-three{grid-template-columns:1fr}}',
    '@media(max-width:620px){.hm-grid,.hm-steps,.hm-two,.hm-links{grid-template-columns:1fr}}',
    '@media(prefers-reduced-motion:reduce){.hm *{transition:none!important;animation:none!important}}'
  ].join('');
  document.head.appendChild(style);

  var main = document.querySelector('.main'), tabs = document.getElementById('moduleTabs');
  var home = document.createElement('div');
  home.id = 'nxHome';
  main.appendChild(home);

  var tab = document.createElement('button');
  tab.className = 'module-tab'; tab.id = 'tabHome'; tab.type = 'button'; tab.innerHTML = '&#x1F3E0; Home';
  tabs.insertBefore(tab, tabs.firstChild);

  // Only offer what this person actually has (Live Trading is hidden until switched on).
  function available(id) { var t = document.getElementById(id); return !!t && t.style.display !== 'none'; }
  function render() {
    var chip = function (tabId, c) { return '<button type="button" class="hm-chip" data-tab="' + tabId + '" data-report="' + c[0] + '">' + c[1] + '</button>'; };
    var head = function (icon, title, text) { return '<article class="hm-card"><div class="hm-ico">' + ICONS[icon] + '</div><h3>' + title + '</h3><p>' + text + '</p><div class="hm-chips">'; };
    var open = function (tabId, label) { return '</div><button type="button" class="hm-open" data-tab="' + tabId + '">' + label + ' &rarr;</button></article>'; };
    var trading = head('trading', 'Trading Agent', 'Forecast financial, currency and commodity markets, and design trading strategies.') +
      TRADING_CHIPS.map(function (c) { return chip('tabTrading', c); }).join('') + open('tabTrading', 'Open Trading Agent');
    var live = head('live', 'Live Trading', 'Trade through a connected broker, starting on a paper account. Every order needs your approval.') +
      ['Risk limits', 'Backtest', 'Kill switch'].map(function (c) { return '<span class="hm-chip">' + c + '</span>'; }).join('') +
      (available('tabLive') ? open('tabLive', 'Open Live Trading') : '</div><div class="hm-off">Not switched on for your account.</div></article>');
    var predict = head('market', 'NexGenPredict', 'Trade Yes or No on economy, market and company events. Practice credits, no real money.') +
      ['Order book', 'Portfolio', 'Settled with evidence'].map(function (c) { return '<span class="hm-chip">' + c + '</span>'; }).join('') +
      (available('tabPredict') ? open('tabPredict', 'Open NexGenPredict') : '</div><div class="hm-off">Not switched on yet.</div></article>');
    var cards = TOOLS.filter(function (t) { return available(t[0]); }).map(function (t) {
      return '<article class="hm-card"><div class="hm-ico">' + ICONS[t[1]] + '</div><h3>' + t[2] + '</h3><p>' + t[3] + '</p><div class="hm-chips">' +
        t[4].map(function (c) {
          return chip(t[0], c);
        }).join('') + '</div><button type="button" class="hm-open" data-tab="' + t[0] + '">Open ' + t[2] + ' &rarr;</button></article>';
    }).join('');
    home.innerHTML = '<div class="hm">' +
      '<section class="hm-hero"><div><div class="hm-eyebrow">NexGen Finance</div>' +
      '<h1>From company records to <span>finished financial work.</span></h1>' +
      '<p class="hm-sub">Draft statements, accounting schedules, audit papers and market analysis in one place. Attach your documents, let NexGen prepare the work, then review and share it.</p>' +
      '<div class="hm-cta"><button type="button" class="hm-btn p" data-tab="tabStatements" data-report="income">Create a report</button>' +
      '<button type="button" class="hm-btn" data-tab="tabTrading">Open the Trading Agent</button></div></div>' +
      orb() + '</section>' +
      '<h2>Your three AI agents</h2><p class="hm-lead">Each one works in four steps: Research, Analysis, Action, then a Quality check.</p><section class="hm-three">' + AGENTS.map(function (a) {
        return '<button type="button" class="hm-agent" data-tab="tabAgents" data-team="' + a[0] + '"><i>' + ICONS[a[1]] + '</i><div><b>' + a[2] + '</b><span>' + a[3] + '</span></div><u>&rarr;</u></button>';
      }).join('') + '</section>' +
      '<h2>Trading</h2><p class="hm-lead">Research the markets, then act on your decisions.</p><section class="hm-two">' + trading + live + predict + '</section>' +
      '<h2>Your finance workspace</h2><p class="hm-lead">Pick a tool, or jump straight to a report.</p><section class="hm-grid">' + cards + '</section>' +
      '<h2>From question to file</h2><section class="hm-steps">' + STEPS.map(function (s, i) {
        return '<div class="hm-step"><em>0' + (i + 1) + '</em><b>' + s[0] + '</b><p>' + s[1] + '</p></div>';
      }).join('') + '</section>' +
      '<h2>NexGen and Corverxis</h2><nav class="hm-links">' + LINKS.map(function (l) {
        return '<a class="hm-link" href="' + l[0] + '" target="_blank" rel="noopener noreferrer"><b>' + l[1] + ' &#8599;</b><span>' + l[2] + '</span></a>';
      }).join('') + '</nav>' +
      '<p class="hm-note">NexGen Finance produces AI-generated drafts and research, which can be wrong. Have a qualified professional review them before you rely on them. Nothing here is investment, tax or audit advice.</p></div>';
  }
  home.onclick = function (e) {
    var el = e.target.closest('[data-tab]');
    if (!el) return;
    var id = el.getAttribute('data-tab'), report = el.getAttribute('data-report');
    document.getElementById(id).click();
    var team = el.getAttribute('data-team');
    if (team) document.querySelector('#sbAgents [data-team="' + team + '"]').click();
    if (report) window.setReportType(id.slice(3).toLowerCase(), report);
  };
  new MutationObserver(function () { if (main.classList.contains('nx-home-on')) render(); })
    .observe(tabs, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });

  var leave = function () { main.classList.remove('nx-home-on'); tab.className = 'module-tab'; };
  function show() {
    tabs.querySelectorAll('.module-tab').forEach(function (b) { b.className = 'module-tab'; });
    tab.className = 'module-tab active';
    render();
    main.classList.add('nx-home-on');
    home.scrollTop = 0;
  }
  tab.onclick = show;
  tabs.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && b !== tab) leave(); });
  var setModule = window.setModule;
  window.setModule = function (mod) { leave(); setModule(mod); };
  var signedIn = window.onSignedIn;
  window.onSignedIn = function (user) { signedIn(user); tab.click(); }; // Home is the first screen
})();
