import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { request as ask } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { createSite } from './index.mjs'

const folder = mkdtempSync(join(tmpdir(), 'site-'))
mkdirSync(join(folder, 'product', 'crm'), { recursive: true })
writeFileSync(join(folder, 'index.html'), 'home'); writeFileSync(join(folder, '404.html'), 'not found'); writeFileSync(join(folder, 'product', 'crm', 'index.html'), 'crm'); writeFileSync(join(folder, 'styles.css'), 'a{}')
const env = { SITE_URL: 'https://site.test', MAIL_TO: 'team@example.test', MAIL_FROM: 'noreply@example.test', ZEPTOMAIL_TOKEN: 'secret', ZEPTOMAIL_API_URL: 'https://mail.test/v1.1/email' }
const good = { first_name: 'Pat', last_name: 'O’Brien', email: 'pat@agency.test', phone: '(805) 555-0142', company: 'ZZTEST Harbor Care', job_title: '', need: 'Hello\nthere', consent: true }
let site; let port; let mails; let works; let logged; let fail = 0
const listen = (over = {}) => new Promise((resolve) => {
  mails = []; works = true; logged = []; fail = 0
  site = createSite({ folder, wait: async () => {}, env: { ...env, ...over }, log: { info: (t) => logged.push(t), error: (t) => logged.push(t) }, fetch: async (url, init) => { if (fail) { fail--; throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ETIMEDOUT' } }) } mails.push({ url, ...init, body: JSON.parse(init.body) }); return { ok: works, status: works ? 201 : 401, json: async () => ({ error: { code: 'X' } }) } } })
  site.listen(0, () => { port = site.address().port; resolve() })
})
const call = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = ask({ port, path, method, headers }, (a) => { let t = ''; a.on('data', (d) => { t += d }); a.on('end', () => resolve({ status: a.statusCode, headers: a.headers, text: t })) })
  r.on('error', reject); r.end(body)
})
let n = 0
const send = (more = {}, headers = {}) => call('/send', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${++n}`, ...headers }, body: JSON.stringify({ ...good, ...more }) })
before(() => listen()); beforeEach(async () => { site.close(); await listen() }); after(() => site.close())

test('pages, redirects and what is not there', async () => {
  assert.equal((await call('/')).text, 'home')
  assert.equal((await call('/product/crm/?a=1')).text, 'crm')
  assert.equal((await call('/product/crm')).headers.location, '/product/crm/')
  assert.equal((await call('/product/')).headers.location, '/')
  for (const path of ['/nope', '/404.html', '/../settings.mjs', '/%2e%2e/settings.mjs', '/%', '/send']) { const a = await call(path); assert.equal(a.status, 404, path); assert.equal(a.text, 'not found') }
  assert.equal((await call('/', { method: 'DELETE' })).status, 405)
  assert.equal((await call('/health')).text, 'ok')
})
test('www leads to the address of the site, and nowhere else', async () => {
  const www = { headers: { host: 'www.site.test' } }
  assert.equal((await call('/product/crm/?a=1', www)).headers.location, 'https://site.test/product/crm/?a=1')
  assert.equal((await call('//evil.test/', www)).headers.location, 'https://site.test/')
})
test('a contact message becomes one email that can be answered', async () => {
  assert.equal((await send()).status, 200)
  const [mail] = mails
  assert.equal(mail.headers.authorization, 'Zoho-enczapikey secret')
  assert.deepEqual(mail.body.to, [{ email_address: { address: 'team@example.test' } }])
  assert.deepEqual(mail.body.reply_to, [{ address: 'pat@agency.test', name: 'Pat O’Brien' }])
  assert.equal(mail.body.subject, 'Website message: Pat O’Brien, ZZTEST Harbor Care')
  assert.match(mail.body.textbody, /Message:\nHello\nthere/); assert.doesNotMatch(mail.body.textbody, /Job title|Preferred/)
  assert.ok(!logged.join().includes('Pat'))
})
test('a demo request says when', async () => {
  await send({ kind: 'demo', days: ['Tuesday', 'Someday'], times: ['Morning', 'Afternoon'] })
  assert.match(mails[0].body.subject, /^Demo request: /); assert.match(mails[0].body.textbody, /Preferred days: Tuesday\nPreferred time: Morning or Afternoon \(Pacific time\)/)
  await send({ kind: 'demo' }); assert.match(mails[1].body.textbody, /Preferred days: Any\nPreferred time: Any/)
})
test('a wrong answer names its field and sends nothing', async () => {
  for (const [field, value] of [['first_name', ' '], ['email', 'a@b'], ['email', 'a@b.co, c@d.co'], ['phone', '12'], ['company', ''], ['need', ''], ['consent', 'true']]) {
    const a = await send({ [field]: value }); assert.equal(a.status, 400, field); assert.equal(JSON.parse(a.text).field, field)
  }
  assert.equal(mails.length, 0)
})
test('line breaks cannot change the subject or the sender', async () => {
  await send({ first_name: 'Pat\r\nBcc: x@y.test', company: 'A\nB' })
  assert.doesNotMatch(mails[0].body.subject + mails[0].body.reply_to[0].name, /[\r\n]/)
})
test('a browser without the script sends the form too', async () => {
  const plain = (body) => call('/send', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': `198.51.100.${++n}` }, body: String(new URLSearchParams(body)) })
  const a = await plain([...Object.entries({ ...good, kind: 'demo', consent: 'on' }), ['days', 'Monday'], ['days', 'Friday']])
  assert.equal(a.status, 303); assert.equal(a.headers.location, '/sent/'); assert.match(mails[0].body.textbody, /Preferred days: Monday, Friday/)
  assert.equal((await plain({ ...good, email: 'x' })).headers.location, '/not-sent/'); assert.equal(mails.length, 1)
})
test('robots, other websites and floods', async () => {
  assert.equal((await send({ website: 'x' })).status, 200); assert.equal(mails.length, 0)
  assert.equal((await send({}, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await send({}, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await send({ need: 'x'.repeat(40_000) })).status, 400)
  const one = { 'cf-connecting-ip': '203.0.113.9' }; const got = []
  for (let i = 0; i < 7; i++) got.push((await send({}, one)).status)
  assert.deepEqual(got, [200, 200, 200, 200, 200, 429, 429]); assert.equal((await send()).status, 200)
  for (let i = 0; i < 200; i++) await send({}, { 'cf-connecting-ip': `192.0.2.${i}` })
  assert.equal(mails.length, 200)
})
test('a connection that breaks is tried again', async () => {
  fail = 2; assert.equal((await send()).status, 200); assert.equal(mails.length, 1); assert.match(logged[0], /ETIMEDOUT/)
  fail = 3; assert.equal((await send()).status, 502); assert.equal(mails.length, 1)
})
test('a failure is told to the visitor and logged without their words', async () => {
  works = false; const a = await send(); assert.equal(a.status, 502); assert.match(logged.at(-1), /answered 401/); assert.ok(!/Pat|pat@/.test(logged.join()))
  site.close(); await listen({ ZEPTOMAIL_TOKEN: '' }); assert.match(logged[0], /ZEPTOMAIL_TOKEN/); assert.equal((await send()).status, 503)
})

/** A stand-in for our app: `says` answers each path, the mail service goes on as before. */
const withApp = async (says) => {
  site.close(); mails = []; logged = []; const asked = []
  site = createSite({ folder, wait: async () => {}, env: { ...env, APP_API: 'https://app.test/' }, log: { info: (t) => logged.push(t), error: (t) => logged.push(t) }, fetch: async (url, init) => {
    const body = init.body && JSON.parse(init.body)
    if (url.startsWith('https://mail.test')) { mails.push(body); return { ok: true, status: 201, json: async () => ({}) } }
    const path = url.replace('https://app.test/api/public', ''); asked.push({ path, body, visitor: init.headers['x-forwarded-for'] })
    const [status, data] = says(path, body); if (!status) throw new TypeError('fetch failed')
    return { ok: status < 300, status, json: async () => data }
  } })
  await new Promise((resolve) => site.listen(0, resolve)); port = site.address().port; return asked
}
const post = (path, body) => call(path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.7' }, body: JSON.stringify(body) })
const start = '2027-01-04T18:00:00.000Z'
const chosen = { kind: 'demo', start, type: 'demo-type', code: '123456', answers: { c_visitor_kind: 'Community care agency', plans: ['A', 'B'] }, zone: 'America/Los_Angeles' }

test('the open times come from our app', async () => {
  const asked = await withApp((path) => {
    if (path.endsWith('/screen')) return [200, { to: 'times', appointment_type_ids: ['demo-type'] }]
    if (path.includes('/slots?')) return [200, { slots: [{ start, end: start }], duration_minutes: 45 }]
    return [200, { page: { questions: [{ key: 'c_visitor_kind', label: 'What best describes you?', type: 'dropdown', before: true, secret: 1 }], verify_contact: true } }]
  })
  const open = JSON.parse((await call('/demo/open')).text); assert.equal(open.code, true); assert.equal(open.questions[0].secret, undefined)
  assert.deepEqual(JSON.parse((await post('/demo/times', { answers: chosen.answers, from: '2027-01-01', to: '2027-02-01' })).text), { type: 'demo-type', minutes: 45, starts: [start] })
  assert.match(asked.at(-1).path, /slots\?type=demo-type&from=2027-01-01&to=2027-02-01$/); assert.equal(asked.at(-1).visitor, '198.51.100.7')
})
test('a visitor who gets no times leaves their details', async () => {
  await withApp(() => [200, { to: 'contact', appointment_type_ids: [] }])
  assert.deepEqual(JSON.parse((await post('/demo/times', { answers: {} })).text), { type: null })
  assert.equal((await send({ kind: 'demo', company: '', answers: { c_visitor_kind: 'Member or family looking for care' } })).status, 200); assert.equal(mails[0].subject, 'Demo request: Pat O’Brien')
  assert.equal((await send({ ...chosen, company: '' })).status, 400)
})
test('a booked demo says so to the visitor and in our mailbox', async () => {
  const asked = await withApp(() => [201, { start, end: start, manage_url: 'https://app.test/m/1' }])
  assert.deepEqual(JSON.parse((await send(chosen)).text), { ok: true, booked: { start, end: start, manage: 'https://app.test/m/1' } })
  assert.equal(asked.length, 1); assert.equal(asked[0].body.organization, good.company); assert.equal(asked[0].body.code, '123456')
  assert.match(mails[0].subject, /^Demo booked: /); assert.match(mails[0].textbody, /Time: .*January 4, 2027/)
})
test('a taken time or a wrong code is told in the words of the app and sends nothing', async () => {
  await withApp(() => [409, { message: 'That time was just taken. Please choose another.' }])
  const answer = await send(chosen); assert.equal(answer.status, 409); assert.match(answer.text, /just taken/); assert.equal(mails.length, 0)
})
test('when the app does not answer, the request still arrives with the wanted time', async () => {
  await withApp(() => [0]); assert.equal((await call('/demo/open')).status, 502)
  assert.deepEqual(JSON.parse((await send(chosen)).text), { ok: true })
  assert.match(mails[0].subject, /^Demo request: /); assert.match(mails[0].textbody, /Wanted time: .*January 4, 2027.*not confirmed/)
})
test('a message becomes one record in the app, tried again with the same id', async () => {
  let failing = 2; const asked = await withApp(() => (failing-- > 0 ? [0] : [201, { ok: true }]))
  await send(); await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(asked.length, 3); assert.equal(new Set(asked.map((one) => one.body.id)).size, 1); assert.equal(asked[2].body.need, good.need); assert.equal(mails.length, 1)
})
test('a phone number the app does not take is told in the message', async () => {
  const asked = await withApp(() => [201, { ok: true }])
  for (const [phone, kept, more] of [['+1 805-555-0142', '805-555-0142', ''], ['(805) 555-0142 ext. 12', '(805) 555-0142', '\nPhone: (805) 555-0142 ext. 12'], ['+44 20 7946 0958', '', '\nPhone: +44 20 7946 0958'], ['', '', '']]) {
    await send({ phone }); const { body } = asked.at(-1); assert.equal(body.phone, kept); assert.equal(body.need, good.need + more)
  }
})
test('without the address of the app there are no times and nothing is sent there', async () => {
  assert.equal((await call('/demo/open')).status, 404); await send(chosen); assert.equal(mails.length, 1)
})
