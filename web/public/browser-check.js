// Before the app loads (NFR-206, 208). Supported: the latest two versions of Chrome, Edge, Safari and Firefox. A browser is judged by what it can do, not by its
// name, so nobody with a working browser is turned away. Written in old JavaScript so that an old browser can read it.
(function () {
  var fine = 'noModule' in document.createElement('script') && typeof window.structuredClone === 'function' && typeof Object.hasOwn === 'function' && typeof [].at === 'function' &&
    typeof window.BroadcastChannel === 'function' && window.CSS && window.CSS.supports && window.CSS.supports('selector(:has(a))');
  if (fine) return;
  var es = (navigator.language || '').toLowerCase().indexOf('es') === 0;
  var box = document.createElement('main'); box.setAttribute('role', 'alert'); box.className = 'ss-old-browser';
  var head = document.createElement('h1'); head.appendChild(document.createTextNode(es ? 'Este navegador es demasiado antiguo' : 'This browser is too old'));
  var say = document.createElement('p'); say.appendChild(document.createTextNode(es ? 'Actualícelo, o use una versión reciente de Chrome, Edge, Safari o Firefox.' : 'Update it, or use a recent version of Chrome, Edge, Safari or Firefox.'));
  box.appendChild(head); box.appendChild(say); document.documentElement.lang = es ? 'es' : 'en';
  document.body.insertBefore(box, document.body.firstChild);
  var app = document.getElementById('root'); if (app) app.parentNode.removeChild(app);
})();
