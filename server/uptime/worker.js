// Asks from outside our network, every five minutes, whether SupportSync answers. Runs as a Cloudflare Worker with a schedule.
// The product hears each result and shows it on the status page. When the product itself is gone, nobody there can raise an alarm: then this sends the email.
// Settings: API_ADDRESS, WEB_ADDRESS, ALERT_TO, ALERT_FROM. Secrets: UPTIME_REPORT_TOKEN, MAIL_URL, MAIL_TOKEN. Storage: STATE (a KV namespace).
const tries = 3; const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function asks(url) {
  try { const r = await fetch(url, { headers: { 'user-agent': 'supportsync-uptime' }, redirect: 'manual', signal: AbortSignal.timeout(10_000) }); return r.status === 200 ? null : `answered ${r.status}`; }
  catch { return 'no answer in 10 seconds'; }
}

/** What does not answer, asked three times before it counts, so that one lost packet wakes nobody. */
export async function look(env, wait = 15_000) {
  let wrong = [];
  for (let n = 0; n < tries; n += 1) {
    if (n) await pause(wait);
    const got = await Promise.all([['Server', `${env.API_ADDRESS}/health`], ['Staff app', `${env.WEB_ADDRESS}/sign-in`], ['Member website', `${env.WEB_ADDRESS}/my`]].map(async ([name, url]) => [name, await asks(url)]));
    wrong = got.filter(([, problem]) => problem).map(([name, problem]) => `${name}: ${problem}`); if (!wrong.length) break;
  }
  return wrong;
}

async function mail(env, subject, text) {
  const r = await fetch(env.MAIL_URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Zoho-enczapikey ${env.MAIL_TOKEN.replace(/^zoho-enczapikey\s+/i, '')}` },
    body: JSON.stringify({ from: { address: env.ALERT_FROM }, to: env.ALERT_TO.split(',').map((address) => ({ email_address: { address: address.trim() } })), subject, textbody: text }) });
  if (!r.ok) throw new Error(`the email was refused with ${r.status}`);
}

export async function run(env, at = new Date(), wait) {
  const wrong = await look(env, wait); const before = JSON.parse((await env.STATE.get('state')) ?? '{"down":null}'); const since = before.down ?? at.toISOString();
  // One email when it goes down, one each hour while it stays down, one when it is back. The state is written only after the email went, so a refused email is sent again.
  if (wrong.length && (!before.told || at - new Date(before.told) >= 3_600_000)) { await mail(env, `SupportSync does not answer since ${since.slice(11, 16)} UTC`, `${wrong.join('\n')}\n\nAsked three times from outside.`); await env.STATE.put('state', JSON.stringify({ down: since, told: at.toISOString() })); }
  if (!wrong.length && before.down) { await mail(env, 'SupportSync answers again', `It did not answer from ${since.slice(11, 16)} UTC to ${at.toISOString().slice(11, 16)} UTC.`); await env.STATE.put('state', '{"down":null}'); }
  await fetch(`${env.API_ADDRESS}/api/public/ops/uptime`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-uptime-token': env.UPTIME_REPORT_TOKEN }, body: JSON.stringify(wrong.length ? { up: false, detail: wrong.join('; ').slice(0, 300) } : { up: true }), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
  return wrong;
}
export default { scheduled: (_event, env, ctx) => ctx.waitUntil(run(env)) };
