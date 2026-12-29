// The app's own start files did not arrive: during a release the old copy of the web server can be asked for the new files, which it does not have.
// The app never starts then, so nothing in it can repair the page (lib/crash.ts is for parts that load later). This stands in the head, before those
// files are asked for, and loads the page again until they arrive. A person is never left with a white page. Written in old JavaScript, like browser-check.js.
(function () {
  var KEY = 'ss.startRetry'; var WAITS = [1, 3, 6, 12, 20, 30]; var failed = false;
  function tries() {
    var kept = JSON.parse(window.sessionStorage.getItem(KEY) || 'null');
    return kept && Date.now() - kept.at < 180000 ? kept.n : 0;
  }
  function say(head, more, button) {
    var box = document.createElement('main'); box.className = 'ss-start'; box.setAttribute('role', 'status');
    if (!button) { var turn = document.createElement('div'); turn.className = 'ss-start-turn'; turn.setAttribute('aria-hidden', 'true'); box.appendChild(turn); }
    var title = document.createElement('h1'); title.appendChild(document.createTextNode(head)); box.appendChild(title);
    if (more) { var line = document.createElement('p'); line.appendChild(document.createTextNode(more)); box.appendChild(line); }
    if (button) { var again = document.createElement('button'); again.type = 'button'; again.appendChild(document.createTextNode(button)); again.onclick = function () { window.location.reload(); }; box.appendChild(again); }
    document.body.insertBefore(box, document.body.firstChild);
  }
  function repair() {
    var es = (navigator.language || '').toLowerCase().indexOf('es') === 0; document.documentElement.lang = es ? 'es' : 'en';
    // Without a count that outlives the page, loading again by itself could go on for ever: the person decides then.
    var n = WAITS.length;
    try { n = tries(); if (n < WAITS.length) window.sessionStorage.setItem(KEY, JSON.stringify({ n: n + 1, at: Date.now() })); } catch (e) { n = WAITS.length; }
    if (n < WAITS.length) { say(es ? 'Actualizando, un momento' : 'Updating, one moment'); window.setTimeout(function () { window.location.reload(); }, WAITS[n] * 1000); return; }
    say(es ? 'La página no se cargó' : 'The page did not load', es ? 'Revise su conexión y vuelva a cargarla.' : 'Check your connection, then load it again.', es ? 'Volver a cargar' : 'Reload');
  }
  window.addEventListener('error', function (event) {
    var part = event.target; var from = part && (part.tagName === 'SCRIPT' ? part.src : part.tagName === 'LINK' ? part.href : '');
    if (failed || !from || from.indexOf(window.location.origin + '/assets/') !== 0) return;
    var app = document.getElementById('root'); if (app && app.firstChild) return;
    failed = true;
    if (document.body) repair(); else document.addEventListener('DOMContentLoaded', repair);
  }, true);
  window.addEventListener('load', function () { if (!failed) try { window.sessionStorage.removeItem(KEY); } catch (e) { /* no storage, nothing kept */ } });
})();
