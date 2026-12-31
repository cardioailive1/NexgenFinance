/* "Custom agent builds": the multi-agent section. */
(function () {
  'use strict';
  var TEAMS = {
    financial: ['Financial Analysis Agent', '\uD83D\uDCCA', 'Statements, ratios, cash flow and accounting treatment', 'e.g. Acme Corporation, FY2025', 'e.g. Assess liquidity and margin trend and recommend actions for next quarter'],
    market: ['Market Analysis Agent', '\uD83C\uDF0D', 'Industry, competitors, valuation and growth drivers', 'e.g. US mid-market payroll software', 'e.g. Size the opportunity and compare the main competitors'],
    trading: ['Trading Analysis Agent', '\uD83D\uDCB9', 'Trend, levels, scenarios and risk limits', 'e.g. EUR/USD or AAPL', 'e.g. 4-week outlook with scenarios and a risk-managed setup']
  };
  var STEPS = [['research', 'Research Agent', 'Gathers facts from your files and web search'], ['calculator', 'Calculator Tool', 'Does the arithmetic in code'],
    ['analysis', 'Analysis Agent', 'Interprets the evidence'], ['risk', 'Risk & Compliance Agent', 'Flags risks and gaps'],
    ['action', 'Action Agent', 'Proposes next steps for approval'], ['quality', 'Quality Agent', 'Reviews and scores the draft'], ['reviser', 'Reviser Agent', 'Runs only if fixes are needed']];
  var INCLUDED = ['Everything in Discovery', 'Agent system architecture & engineering', 'LLM orchestration & tool use', 'API & data integrations',
    'Evaluation & regression testing', 'Staging & production deployment', 'Observability & monitoring setup', 'Handoff documentation & runbook', '30-day post-launch support'];
  var team = 'financial', open = false, state = {};
  var $ = function (id) { return document.getElementById(id); };
  function current() { return state[team] || (state[team] = { steps: {}, result: null, error: '', running: false, subject: '', objective: '' }); }

  function paintSteps() {
    var box = $('nxPipe'); if (!box) return;
    var s = current();
    box.innerHTML = STEPS.map(function (x) {
      var e = s.steps[x[0]] || {};
      var note = e.status === 'done' ? (e.ms / 1000).toFixed(1) + 's' + (e.note ? ' · ' + e.note : '') : e.status === 'running' ? 'Working…' : e.status === 'failed' ? 'Failed' : x[2];
      return '<li class="nx-step ' + (e.status || '') + '"><i></i><div><b>' + esc(x[1]) + '</b><span>' + esc(note) + '</span></div></li>';
    }).join('');
  }
  function paintResult() {
    var s = current(), out = $('outputContainer'), btn = $('genBtn');
    if (btn) { btn.disabled = s.running; btn.textContent = s.running ? 'Agents working…' : 'Run agent team'; }
    if (!out) return;
    if (s.result) {
      _lastReportText = s.result; _lastReportTitle = TEAMS[team][0] + ' - ' + s.subject;
      renderReportOutput(s.result, team === 'trading');
    } else out.innerHTML = s.error ? '<div class="panel" style="color:var(--red)">' + esc(s.error) + '</div>' : '';
  }

  function render() {
    var t = TEAMS[team], s = current();
    $('wsTitle').textContent = 'Custom agent builds';
    $('wsSub').textContent = 'Multi-agent systems for financial, market and trading analysis';
    $('sbAgents').querySelectorAll('.sb-item').forEach(function (el) { el.className = 'sb-item' + (el.getAttribute('data-team') === team ? ' active' : ''); });
    $('wsBody').innerHTML =
      '<div class="panel"><div class="panel-title">' + esc(t[0]) + '</div><div class="panel-sub">' + esc(t[2]) + '</div>' +
      '<ol class="nx-pipe" id="nxPipe"></ol>' +
      '<div class="field-row single"><div><label class="field-label" for="f_subject">Subject</label><input class="field-input" id="f_subject" maxlength="120" placeholder="' + esc(t[3]) + '"/></div></div>' +
      '<div class="field-row single"><div><label class="field-label" for="f_objective">Objective</label><textarea class="field-textarea" id="f_objective" maxlength="2000" placeholder="' + esc(t[4]) + '"></textarea></div></div>' +
      '<div style="display:flex;gap:10px"><button class="btn btn-primary" id="genBtn" type="button">Run agent team</button></div>' +
      '<div class="nx-hint">One run uses one report credit and takes several model calls, so allow a few minutes.' + (team === 'financial' ? '' : ' The subject is sent to web search.') + '</div></div>' +
      '<div id="outputContainer"></div>' +
      '<div class="panel" style="margin-top:20px"><div class="panel-title">What\u2019s included in a custom agent build</div><div class="panel-sub">Tailored agent systems from Corverxis Technologies</div>' +
      '<ul class="nx-inc">' + INCLUDED.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ul>' +
      '<a class="btn btn-ghost" data-contact="Custom agent build" href="mailto:support@corverxis.com?subject=Custom%20agent%20build">Talk to us</a></div>';
    $('f_subject').value = s.subject; $('f_objective').value = s.objective;
    $('f_subject').oninput = function () { s.subject = this.value; };
    $('f_objective').oninput = function () { s.objective = this.value; };
    $('genBtn').onclick = run;
    if (window.nxDocs) { nxDocs.mount(); var h = $('wsBody').querySelector('.nx-attach .nx-hint'); if (h) h.textContent = 'Files are read in your browser and only their text is sent for analysis.'; }
    paintSteps(); paintResult();
  }

  function run() {
    var key = team, s = current();
    if (s.running) return;
    if (s.subject.trim().length < 2) return toast('Enter a subject');
    if (s.objective.trim().length < 10) return toast('Describe the objective in a sentence');
    if (window.nxDocs && nxDocs.busy()) return toast('Still reading your files, one moment');
    var payload = JSON.stringify({ team: key, subject: s.subject.trim(), objective: s.objective.trim(), documents: window.nxDocs ? nxDocs.payload() : [] });
    s.steps = {}; s.result = null; s.error = ''; s.running = true;
    paintSteps(); paintResult();
    var refresh = function () { if (open && team === key) { paintSteps(); paintResult(); } };
    var post = function () { return fetch(API_BASE + '/api/agents/run', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: payload }); };
    var handle = function (line) {
      if (!line.trim()) return;
      var e = JSON.parse(line);
      if (e.type === 'agent') { s.steps[e.id] = e; if (open && team === key) paintSteps(); }
      else if (e.type === 'error') s.error = e.error;
      else if (e.type === 'result') {
        s.result = e.output;
        if (e.trialsRemaining !== null) updateTrialDisplay(e.trialsRemaining);
      }
    };
    post().then(function (r) {
      return r.status === 401 ? refreshAuth().then(function (ok) { return ok ? post() : r; }) : r;
    }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (e) {
        throw new Error(r.status === 401 ? 'Your session expired. Please sign in again.' : e.error || 'Server error ' + r.status);
      });
      var reader = r.body.getReader(), decoder = new TextDecoder(), buffer = '';
      return (function read() {
        return reader.read().then(function (chunk) {
          buffer += decoder.decode(chunk.value || new Uint8Array(), { stream: !chunk.done });
          var lines = buffer.split('\n'); buffer = chunk.done ? '' : lines.pop();
          lines.forEach(handle);
          if (!chunk.done) return read();
          if (!s.result && !s.error) throw new Error('The connection closed before the run finished.');
        });
      })();
    }).catch(function (e) { s.error = e.message; })
      .finally(function () { s.running = false; refresh(); });
  }

  var tab = document.createElement('button');
  tab.className = 'module-tab'; tab.id = 'tabAgents'; tab.type = 'button'; tab.innerHTML = '&#x1F916; Agent Builds';
  $('moduleTabs').appendChild(tab);
  var side = document.createElement('div');
  side.className = 'sb-section'; side.id = 'sbAgents'; side.style.display = 'none';
  side.innerHTML = '<div class="sb-label">Agent teams</div>' + Object.keys(TEAMS).map(function (k) {
    return '<div class="sb-item" data-team="' + k + '"><span class="sb-icon">' + TEAMS[k][1] + '</span> ' + TEAMS[k][0] + '</div>';
  }).join('');
  $('sbTrading').after(side);
  side.addEventListener('click', function (e) {
    var item = e.target.closest('[data-team]');
    if (item) { team = item.getAttribute('data-team'); render(); }
  });
  var originalSetModule = window.setModule;
  window.setModule = function (mod) {
    open = false; side.style.display = 'none'; tab.className = 'module-tab';
    originalSetModule(mod);
  };
  tab.onclick = function () {
    open = true;
    document.querySelectorAll('.module-tab').forEach(function (b) { b.className = 'module-tab'; });
    document.querySelectorAll('.sidebar .sb-section').forEach(function (b) { b.style.display = 'none'; });
    tab.className = 'module-tab active'; side.style.display = 'block';
    render();
  };
})();
