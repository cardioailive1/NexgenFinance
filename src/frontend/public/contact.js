/* Contact form. Opens from any element with data-contact="<topic>". */
(function () {
  'use strict';
  var box;
  var field = 'display:block;width:100%;box-sizing:border-box;margin:4px 0 12px;padding:10px 12px;border-radius:8px;border:1px solid var(--b2,#ccc);background:transparent;color:inherit;font:inherit;font-size:14px';
  var button = 'padding:10px 16px;border-radius:8px;border:1px solid var(--b2,#ccc);font:inherit;font-size:13px;font-weight:600;cursor:pointer';

  function input(label, name, attrs) {
    return '<label style="font-size:12px;font-weight:600">' + label + '<input name="' + name + '" ' + attrs + ' style="' + field + '"></label>';
  }

  function build() {
    box = document.createElement('dialog');
    box.id = 'nxContact';
    box.setAttribute('aria-labelledby', 'nxContactTitle');
    box.style.cssText = 'width:min(440px,calc(100vw - 32px));max-height:90vh;box-sizing:border-box;padding:24px;border-radius:16px;border:1px solid var(--b3,#888);background:var(--surface,#fff);color:var(--text,#111)';
    box.innerHTML = '<form novalidate><h2 id="nxContactTitle" style="margin:0 0 4px;font-size:20px;color:var(--strong,inherit)">Talk to us</h2>' +
      '<p style="margin:0 0 16px;font-size:12.5px;color:var(--muted,#666)">Your message goes to support@corverxis.com and we reply by email.</p>' +
      input('Name', 'name', 'required maxlength="100" autocomplete="name"') +
      input('Email', 'email', 'type="email" required maxlength="200" autocomplete="email"') +
      input('Company (optional)', 'company', 'maxlength="150" autocomplete="organization"') +
      '<label style="font-size:12px;font-weight:600">Message<textarea name="message" required rows="4" maxlength="4000" style="' + field + ';resize:vertical"></textarea></label>' +
      '<input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px">' +
      '<p role="status" style="margin:0 0 12px;font-size:12.5px;min-height:1em"></p>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" data-close style="' + button + ';background:transparent;color:inherit">Close</button>' +
      '<button type="submit" style="' + button + ';background:var(--accent,#00708f);color:var(--on-accent,#fff)">Send message</button></div></form>';
    document.body.appendChild(box);
    box.querySelector('[data-close]').onclick = function () { box.close(); };
    box.querySelector('form').onsubmit = send;
  }

  function send(e) {
    e.preventDefault();
    var form = e.target, say = form.querySelector('[role=status]'), go = form.querySelector('[type=submit]');
    var data = { topic: box.getAttribute('data-topic') };
    ['name', 'email', 'company', 'message', 'website'].forEach(function (n) { data[n] = form.elements[n].value; });
    go.disabled = true; say.textContent = 'Sending…';
    fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-NX-Trade': '1' }, body: JSON.stringify(data) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) throw new Error(d.error || 'The message could not be sent. Please email support@corverxis.com.');
          form.reset(); say.textContent = 'Thank you. Your message has been sent.';
        });
      })
      .catch(function (err) { say.textContent = err.message; })
      .finally(function () { go.disabled = false; });
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-contact]');
    if (!el || typeof HTMLDialogElement !== 'function') return; // old browsers keep the email link
    e.preventDefault();
    if (!box) build();
    box.setAttribute('data-topic', el.getAttribute('data-contact'));
    box.querySelector('[role=status]').textContent = '';
    if (window._user) {
      var f = box.querySelector('form').elements;
      f.name.value = f.name.value || window._user.name || '';
      f.email.value = f.email.value || window._user.email || '';
    }
    box.showModal();
  });
})();
