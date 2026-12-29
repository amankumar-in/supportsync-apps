// The pages of the app with recorded answers about made-up people, and no server behind them: nothing is asked, saved or sent. `?as=hr` says as whom.
(() => {
  if (/[?&]missed/.test(location.search)) window.name = 'missed=1'; const asked = new URLSearchParams(location.search).get('as'); if (asked) sessionStorage.setItem('look-as', asked); const as = sessionStorage.getItem('look-as') ?? 'hr';
  const missed = new Map(); window.lookMissed = missed; const answers = fetch(`/look/answers.json?as=${as}`).then((r) => r.json()); const real = window.fetch.bind(window);
  const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  const bytes = (v) => new Response(Uint8Array.from(atob(v.b64), (c) => c.charCodeAt(0)), { status: 200, headers: { 'content-type': v.type } });
  const PERSON = /[0-9a-f]{8}-[0-9a-f-]{27}/g;
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? String(input), location.href); if (!url.pathname.startsWith('/api/')) return real(input, init);
    const method = (init?.method ?? input.method ?? 'GET').toUpperCase(); const { said } = await answers; const path = url.pathname + url.search; const body = typeof init?.body === 'string' ? init.body : '';
    const at = `${method} ${path}`; const keys = Object.keys(said).filter((k) => k === at || k.startsWith(`${at} `)); const about = body.match(PERSON) ?? [];
    const key = keys.find((k) => k === `${at} ${body}` || k === at) ?? keys.find((k) => about.length && about.every((id) => k.includes(id))) ?? (about.length ? undefined : keys[0]);
    if (key !== undefined) return said[key]?.b64 ? bytes(said[key]) : json(200, said[key]);
    missed.set(`${at} ${body}`, 1); if (asked && new URLSearchParams(window.name).get('missed')) { let box = document.getElementById('look-missed'); if (!box) { box = document.createElement('pre'); box.id = 'look-missed'; document.body?.append(box); } box.textContent = [...missed.keys()].join('\n'); }
    if (/\/api\/o\/[a-z_]+\/query$/.test(path)) return json(200, { records: [], total: 0, page: 1, pageSize: 50 });
    return json(method === 'GET' ? 404 : 400, { code: 'look', message: 'This is a picture of the page. Nothing is saved here.' });
  };
  window.WebSocket = class extends EventTarget { constructor() { super(); this.readyState = 0; } close() {} send() {} }; window.EventSource = class extends EventTarget { close() {} };
})();
