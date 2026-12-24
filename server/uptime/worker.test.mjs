// node --test server/uptime/worker.test.mjs
import assert from 'node:assert/strict'; import { test } from 'node:test'; import { run } from './worker.js';
test('one email when it goes down, none in between, one an hour later, one when it is back', async () => {
  let up = false; let refuse = false; const mails = []; const reports = []; const kept = new Map(); const env = { API_ADDRESS: 'https://api.test', WEB_ADDRESS: 'https://app.test', ALERT_TO: 'a@x.test', ALERT_FROM: 'b@x.test', MAIL_URL: 'https://mail.test', MAIL_TOKEN: 't', UPTIME_REPORT_TOKEN: 'u', STATE: { get: async (k) => kept.get(k) ?? null, put: async (k, v) => { kept.set(k, v); } } };
  globalThis.fetch = async (url, o = {}) => { if (url === 'https://mail.test') { if (refuse) return new Response('', { status: 500 }); mails.push(JSON.parse(o.body).subject); return new Response('{}'); } if (url.endsWith('/uptime')) { reports.push(JSON.parse(o.body).up); return new Response('{}'); } if (!up && url.endsWith('/health')) throw new Error('down'); return new Response('ok'); };
  const at = (m) => new Date(Date.UTC(2026, 0, 1, 10, m));
  refuse = true; await assert.rejects(run(env, at(0), 0)); refuse = false;
  await run(env, at(5), 0); await run(env, at(10), 0); await run(env, at(65), 0); assert.equal(mails.length, 2); assert.match(mails[0], /does not answer since 10:05/);
  up = true; await run(env, at(70), 0); await run(env, at(75), 0); assert.equal(mails.length, 3); assert.equal(mails[2], 'SupportSync answers again'); assert.deepEqual(reports, [false, false, false, true, true]);
});
