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
