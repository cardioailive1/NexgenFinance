/* Plans and payment. Card details are entered on Stripe's pages, never here. */
(function () {
  'use strict';
  var PRICES = { analyst: { month: '$69', year: '$690' }, pro: { month: '$199', year: '$1,990' } };
  var every = 'month', busy = false;
  // Read now: the app tidies the address as soon as it starts.
  var back = new URLSearchParams(window.location.search).get('billing');

  function interval(value) {
    every = value;
    document.querySelectorAll('#upgradeWall [data-interval]').forEach(function (b) {
      b.className = 'btn ' + (b.getAttribute('data-interval') === value ? 'btn-primary' : 'btn-ghost');
    });
    document.querySelectorAll('#upgradeWall [data-price]').forEach(function (el) {
      el.textContent = PRICES[el.getAttribute('data-price')][value];
      el.nextElementSibling.textContent = value === 'month' ? ' /user/mo' : ' /user/yr';
    });
  }

  function go(path, body) {
    if (busy) return;
    busy = true;
    fetch('/api/billing/' + path, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-NX-Trade': '1' }, body: JSON.stringify(body || {}),
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          if (r.status === 401) throw new Error('Please sign in again.');
          if (!r.ok || !data.url) throw new Error(data.error || 'Payment could not be started.');
          window.location.assign(data.url);
        });
      })
      .catch(function (e) { toast(e.message); })
      .finally(function () { busy = false; });
  }

  // Keeps the pricing screen up, with no way past it, until there is a plan. The server enforces limits too.
  function lock(on) {
    var wall = document.getElementById('upgradeWall');
    if (!wall) return;
    if (on) wall.classList.add('on');
    else if (wall.getAttribute('data-locked')) wall.classList.remove('on');
    wall.setAttribute('data-locked', on ? '1' : '');
    document.getElementById('wallClose').style.display = on ? 'none' : '';
    document.getElementById('wallExit').style.display = on ? 'flex' : 'none';
    for (var el = wall; el && el !== document.body; el = el.parentElement) {
      Array.prototype.forEach.call(el.parentElement.children, function (other) {
        if (other !== el && !/^(toast|nfPolicyModal)$/.test(other.id)) other.inert = on;
      });
    }
  }

  function refresh(sync) {
    return fetch('/api/billing/status' + (sync ? '?sync=1' : ''), { credentials: 'include' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s) return;
        var manage = document.getElementById('billingManage');
        if (manage) manage.style.display = s.canManage ? 'inline-flex' : 'none';
        if (s.plan !== 'FREE' && window._user) { window._user.plan = s.plan; updateTrialDisplay(window._user); lock(false); }
        return s;
      })
      .catch(function () {});
  }

  window.nxBilling = {
    interval: interval,
    lock: lock,
    subscribe: function (plan) { go('checkout', { plan: plan, interval: every }); },
    manage: function () { go('portal'); },
  };

  document.addEventListener('DOMContentLoaded', function () {
    refresh(Boolean(back)).then(function (s) {
      if (back === 'success' && s) setTimeout(function () { toast(s.plan === 'FREE' ? 'Payment is still processing. Your plan will update shortly.' : 'You are on the ' + s.planName + ' plan. Thank you.'); }, 900);
    });
  });
})();
