// The pages of the app with recorded answers about made-up people, and no server behind them: nothing is asked, saved or sent.
(() => {
  // ?sheet=/a,/b,/c shows several pages beside each other at phone size.
  const sheet = new URLSearchParams(location.search).get('sheet');
  if (sheet && window === window.top) { window.stop(); setTimeout(() => { document.documentElement.innerHTML = '<body></body>'; document.body.style.cssText = 'margin:0;background:#777;display:flex;gap:12px'; for (const to of sheet.split(',')) { const f = document.createElement('iframe'); f.src = to; f.style.cssText = 'width:390px;height:900px;border:0;background:#fff;flex:none'; document.body.append(f); } }, 0); return; }
  const missed = new Map(); const box = document.createElement('pre'); box.id = 'look-missed'; box.hidden = !/[?&]missed/.test(location.search); box.style.cssText = 'position:fixed;inset:auto 0 0 0;max-height:40vh;overflow:auto;z-index:99999;background:#fff;color:#000;font:12px monospace;margin:0;padding:8px';
  const answers = fetch('/look/answers.json').then((r) => r.json()); const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? String(input), location.href); if (!url.pathname.startsWith('/api/')) return real(input, init);
    const method = (init?.method ?? input.method ?? 'GET').toUpperCase(); const all = await answers; const path = url.pathname + url.search; const body = typeof init?.body === 'string' ? init.body : '';
    const found = all[`${method} ${path}${method === 'GET' ? '' : ` ${body}`}`] ?? (method === 'POST' && path.startsWith('/api/console/people/search') ? all[Object.keys(all).find((k) => k.includes('people/search'))] : undefined);
    const answer = (status, json) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
    if (found !== undefined) return answer(200, found);
    if (path === '/api/console/today/seen') return answer(200, { ok: true });
    missed.set(`${method} ${path} ${body}`, 1); box.textContent = [...missed.keys()].join('\n'); if (!box.isConnected) document.body?.append(box);
    return answer(method === 'GET' ? 404 : 400, { code: 'look', message: 'This is a picture of the page. Nothing is saved here.' });
  };
  window.WebSocket = class extends EventTarget { constructor() { super(); this.readyState = 0; } close() {} send() {} }; window.EventSource = class extends EventTarget { close() {} };
})();
