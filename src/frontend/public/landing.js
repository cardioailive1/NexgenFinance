/* Marketing page: sign-in dialog, price toggle, and "Open app" for people already signed in. */
(function () {
  'use strict';
  var dialog = document.getElementById('auth'), signedIn = false;
  var TEXT = {
    up: ['Create your account', 'Continue with a provider. Your account is created on first sign-in.'],
    in: ['Welcome back', 'Sign in with the provider you used before.']
  };
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-auth]');
    if (b) {
      if (signedIn) return window.location.assign('/app');
      var t = TEXT[b.getAttribute('data-auth')];
      document.getElementById('authTitle').textContent = t[0];
      document.getElementById('authText').textContent = t[1];
      dialog.showModal();
    }
    if (e.target === dialog || e.target.closest('.close')) dialog.close();
    var every = e.target.closest('[data-every]');
    if (every) {
      var year = every.getAttribute('data-every') === 'year';
      document.querySelectorAll('[data-every]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === every)); });
      document.querySelectorAll('[data-price]').forEach(function (p) {
        p.textContent = { analyst: ['$69', '$690'], desk: ['$199', '$1,990'] }[p.getAttribute('data-price')][year ? 1 : 0];
        p.nextElementSibling.textContent = year ? ' /user/year' : ' /user/month';
      });
    }
  });

  var error = new URLSearchParams(window.location.search).get('error');
  if (error) {
    var box = document.getElementById('err');
    box.textContent = error === 'provider_not_configured' ? 'That sign-in option is not available yet. Try another.' : 'Sign-in did not complete. Please try again.';
    box.style.display = 'block';
    history.replaceState(null, '', '/');
  }

  var me = function () { return fetch('/api/auth/me', { credentials: 'include' }).then(function (r) { return r.ok; }); };
  me().then(function (ok) {
    if (ok) return true;
    return fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' }).then(function (r) { return r.ok; });
  }).then(function (ok) {
    if (!ok) return;
    signedIn = true;
    document.querySelectorAll('[data-signed-out]').forEach(function (b) { b.style.display = 'none'; });
    document.querySelectorAll('header [data-auth], .hero [data-auth], .final [data-auth]').forEach(function (b) { b.textContent = 'Open app'; });
  }).catch(function () {});

  if ('IntersectionObserver' in window) {
    var seen = new IntersectionObserver(function (es) { es.forEach(function (x) { if (x.isIntersecting) { x.target.classList.add('in'); seen.unobserve(x.target); } }); }, { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach(function (el) { seen.observe(el); });
  } else document.querySelectorAll('.reveal').forEach(function (el) { el.classList.add('in'); });
})();
