// The contact form and the demo request: checked here once more, limited against spam, and sent as one email through ZeptoMail.
// With APP_API set, the same message also becomes a record in our app, and a demo with a chosen time is booked there.
// Nothing is stored here, and the log never holds what a visitor wrote.
import { randomUUID } from 'node:crypto'
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import { createApp, Refused } from './demo.mjs'

// Node gives each address of the email service a quarter of a second to answer, too little across an ocean.
setDefaultAutoSelectFamilyAttemptTimeout(3000)

const LIMITS = [{ messages: 5, minutes: 10 }, { messages: 15, minutes: 24 * 60 }] // from one visitor
const ALL = { messages: 200, minutes: 24 * 60 } // from everybody, so that nobody can fill the mailbox
const MAX_BYTES = 32 * 1024
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const TIMES = ['Morning', 'Afternoon']
const KINDS = { contact: { title: 'Website message', need: 'Message' }, demo: { title: 'Demo request', need: 'Programs' } }
const FIELDS = [
  { key: 'first_name', label: 'First name', needed: true }, { key: 'last_name', label: 'Last name', needed: true }, { key: 'email', label: 'Work email', needed: true },
  { key: 'phone', label: 'Phone' }, { key: 'company', label: 'Agency or company', needed: true }, { key: 'job_title', label: 'Job title' },
]

const line = (value, most = 200) => (typeof value === 'string' ? value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, most) : '')
const words = (value) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim().slice(0, 4000) : '')
/** Answers to the questions of the booking page. The app checks them again against its own list. */
const answersOf = (value) => Object.fromEntries(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {}).slice(0, 30)
  .map(([key, given]) => [line(key, 80), Array.isArray(given) ? given.slice(0, 50).map((one) => line(one)).filter(Boolean) : words(given)]).filter(([key, given]) => key && given.length))
const startOf = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null)
const chosen = (value, from) => (Array.isArray(value) ? from.filter((one) => value.includes(one)) : [])
const problem = (field, message) => ({ status: 400, body: { message, field } })

/** What the visitor wrote, or what is wrong with it. */
export function read(raw) {
  const kind = Object.hasOwn(KINDS, raw.kind) ? raw.kind : 'contact'; const facts = {}
  const answers = kind === 'demo' ? answersOf(raw.answers) : {}; const asked = Object.keys(answers).length > 0
  for (const { key, label, needed } of FIELDS) {
    facts[key] = line(raw[key])
    // Somebody whom our questions lead to no demo, such as a family looking for care, has no agency to name.
    if (needed && !facts[key] && !(key === 'company' && asked && !startOf(raw.start))) return { wrong: problem(key, `${label} is required.`) }
  }
  if (!/^[^\s@<>"(),;:]+@[^\s@<>"(),;:.]+(\.[^\s@<>"(),;:.]+)+$/.test(facts.email)) return { wrong: problem('email', 'Enter a valid work email.') }
  if (facts.phone && !/^\+?[\d\s().-]{7,}(\s*(x|ext\.?)\s*\d+)?$/i.test(facts.phone)) return { wrong: problem('phone', 'Enter a valid phone number.') }
  facts.need = words(raw.need)
  if (!facts.need && !asked) return { wrong: problem('need', kind === 'demo' ? 'Which programs do you run? is required.' : 'How can we help? is required.') }
  if (raw.consent !== true) return { wrong: problem('consent', 'Your agreement is required.') }
  return { id: randomUUID(), kind, facts, answers, days: chosen(raw.days, DAYS), times: chosen(raw.times, TIMES), start: kind === 'demo' ? startOf(raw.start) : null, type: line(raw.type, 60), code: line(raw.code, 12), zone: line(raw.zone, 60), wanted: kind === 'demo' ? startOf(raw.wanted) : null }
}

const pacific = (start) => `${new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(start))} (Pacific time)`
const letter = ({ kind, facts, days, times, wanted, booked, said = [] }) => {
  const name = `${facts.first_name} ${facts.last_name}`; const { need } = KINDS[kind]; const title = booked ? 'Demo booked' : KINDS[kind].title
  return {
    name, subject: `${title}: ${[name, facts.company].filter(Boolean).join(', ')}`.slice(0, 200),
    text: [
      `Name: ${name}`, ...FIELDS.slice(2).filter(({ key }) => facts[key]).map(({ key, label }) => `${label}: ${facts[key]}`),
      ...(booked ? [`Time: ${pacific(booked.start)}`] : wanted ? [`Wanted time: ${pacific(wanted)}. The booking was not confirmed: look in the calendar, then answer.`] : kind === 'demo' ? [`Preferred days: ${days.join(', ') || 'Any'}`, `Preferred time: ${times.join(' or ') || 'Any'} (Pacific time)`] : []),
      ...(said.length ? ['', ...said] : []), ...(facts.need ? ['', `${need}:`, facts.need] : []), '', '---', `Sent from the ${kind === 'demo' ? '"Book a demo"' : '"Contact us"'} page. The sender agreed to be contacted. Reply to this email to answer.${booked ? ' The demo is in our calendar in SupportSync.' : ''}`,
    ].join('\n'),
  }
}

/** The address of the proxy in front of this server is not the visitor's. */
const visitorOf = (request) => String(request.headers['cf-connecting-ip'] ?? String(request.headers['x-forwarded-for'] ?? '').split(',').at(-1)).trim() || request.socket.remoteAddress || 'unknown'
/** One person has a whole range of version 6 addresses. */
const network = (address) => (address.includes(':') && !address.includes('.') ? address.split(':').slice(0, 4).join(':') : address)

const fromForm = (body) => { const given = new URLSearchParams(body); return { ...Object.fromEntries(given), days: given.getAll('days'), times: given.getAll('times'), consent: given.has('consent') } }
const reason = (error) => (error.name === 'TimeoutError' ? 'the email service did not answer' : [error.message, error.cause?.code ?? error.cause?.errors?.[0]?.code].filter(Boolean).join(', '))
const readBody = (request) => new Promise((resolve, reject) => {
  const parts = []; let size = 0
  request.on('data', (part) => { size += part.length; if (size <= MAX_BYTES) parts.push(part) })
  request.on('end', () => (size > MAX_BYTES ? reject(new Error('too large')) : resolve(Buffer.concat(parts).toString('utf8'))))
  request.on('error', reject)
})

/** The conditions for every request a page of this website makes. */
const fromOurPage = (request) => { const site = request.headers['sec-fetch-site']; return !site || site === 'same-origin' }

export function createForms({ env, fetch: post, log, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  const { MAIL_TO, MAIL_FROM, ZEPTOMAIL_TOKEN, ZEPTOMAIL_API_URL } = env
  const missing = Object.entries({ MAIL_TO, MAIL_FROM, ZEPTOMAIL_TOKEN, ZEPTOMAIL_API_URL }).filter(([, value]) => !value?.trim()).map(([name]) => name)
  if (missing.length) log.error(`The forms cannot send email. Missing settings: ${missing.join(', ')}`)
  const sent = new Map() // visitor → times of the last day
  let everybody = []

  /** True when this message is one too many. Counts it otherwise. */
  const tooMany = (visitor) => {
    const now = Date.now(); const since = (minutes) => (time) => time > now - minutes * 60_000
    everybody = everybody.filter(since(ALL.minutes))
    for (const [who, times] of sent) if (!times.some(since(LIMITS.at(-1).minutes))) sent.delete(who)
    const own = sent.get(visitor) ?? []
    if (everybody.length >= ALL.messages || LIMITS.some(({ messages, minutes }) => own.filter(since(minutes)).length >= messages)) return true
    everybody.push(now); sent.set(visitor, [...own, now]); return false
  }

  const app = createApp({ env, fetch: post })
  /** Keeps the message as a record in our app too. The id makes one record of it, however often it is sent. */
  const keep = async (visitor, { id, kind, facts, days, times, answers, wanted }) => {
    if (!app.on) return
    for (const pause of [5_000, 60_000, 600_000, 3_600_000, null]) {
      try { await app.message(visitor, { id, kind, ...facts, days, times, answers, wanted, consent: true, page: kind === 'demo' ? '/book-a-demo/' : '/contact/' }); return } catch (error) { log.error(`A ${kind} message is not in the app yet: ${reason(error)}`); if (error instanceof Refused && error.status === 400) return }
      if (pause === null) return
      await wait(pause)
    }
  }
  const book = async (visitor, message) => {
    try { return await app.book(visitor, message) } catch (error) { if (error instanceof Refused && error.status !== 429) throw error; log.error(`A demo could not be booked in the app: ${reason(error)}`); return null }
  }

  /** What the page asks while a visitor chooses a time. */
  const demo = async (request, answer) => {
    const visitor = visitorOf(request)
    try {
      if (!app.on || !fromOurPage(request)) return answer(404, { message: 'There are no times here.' })
      if (request.method === 'GET') return answer(200, await app.open(visitor))
      const raw = JSON.parse(await readBody(request))
      if (request.url === '/demo/code') { await app.code(visitor, line(raw.email)); return answer(200, { ok: true }) }
      const day = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '')
      return answer(200, await app.times(visitor, { answers: answersOf(raw.answers), from: day(raw.from), to: day(raw.to) }))
    } catch (error) {
      if (error instanceof Refused) return answer(error.status, { message: error.message })
      log.error(`No times for a demo: ${reason(error)}`); return answer(502, { message: 'There are no times right now.' })
    }
  }

  const send = async (message) => {
    const { name, subject, text } = letter(message)
    const deliver = () => post(ZEPTOMAIL_API_URL.trim(), {
      method: 'POST', signal: AbortSignal.timeout(8_000),
      headers: { authorization: `Zoho-enczapikey ${ZEPTOMAIL_TOKEN.trim().replace(/^zoho-enczapikey\s+/i, '')}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        from: { address: MAIL_FROM.trim(), name: 'SupportSync website' }, to: [{ email_address: { address: MAIL_TO.trim() } }],
        reply_to: [{ address: message.facts.email, name }], subject, textbody: text, client_reference: message.id, track_opens: false, track_clicks: false,
      }),
    })
    // A second copy in our own mailbox does no harm, a lost message does: so every failure that may pass is tried again.
    let response
    for (const pause of [500, 1500, null]) {
      try { response = await deliver(); if (response.status !== 429 && response.status < 500) break } catch (error) { if (pause === null) throw error; log.error(`Trying again: ${reason(error)}`) }
      if (pause !== null) await wait(pause)
    }
    if (!response.ok) { const said = await response.json().catch(() => null); throw new Error(`The email service answered ${response.status} ${said?.error?.code ?? ''} ${said?.error?.details?.[0]?.code ?? ''}`.trim()) }
  }

  const forms = async (request, reply) => {
    const plain = /^application\/x-www-form-urlencoded\b/i.test(request.headers['content-type'] ?? '')
    /** A browser that did not load the script sends the form itself and gets a page back. */
    const answer = (status, body) => reply(status, body, plain ? (status === 200 ? '/sent/' : '/not-sent/') : null)
    try {
      // Another website cannot send through this form: a browser says where the page came from.
      if (!fromOurPage(request)) return answer(403, { message: 'Use the form on our website.' })
      if (!plain && !/^application\/json\b/i.test(request.headers['content-type'] ?? '')) return answer(415, { message: 'Use the form on our website.' })
      let raw
      try { const body = await readBody(request); raw = plain ? fromForm(body) : JSON.parse(body) } catch { return answer(400, { message: 'The message could not be read.' }) }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return answer(400, { message: 'The message could not be read.' })
      if (raw.website) return answer(200, { ok: true }) // people never see this field, so a robot filled it in
      const message = read(raw)
      if (message.wrong) return answer(message.wrong.status, message.wrong.body)
      if (missing.length) return answer(503, { message: 'The message could not be sent.' })
      const visitor = visitorOf(request)
      // A code that was typed wrong or a time that was just taken is answered by the app and costs no message.
      if (message.start && app.on) message.booked = await book(visitor, message)
      if (!message.booked) message.wanted ??= message.start
      message.said = app.said(message.answers)
      if (message.booked) {
        send(message).then(() => log.info('Sent one booked demo'), (error) => log.error(`A booked demo was not emailed: ${reason(error)}`))
        const { start, end, manage_url: manage } = message.booked; return answer(200, { ok: true, booked: { start, end, manage: /^https?:/.test(manage) ? manage : null } })
      }
      if (tooMany(network(visitor))) return answer(429, { message: 'Too many messages.' })
      const kept = keep(visitor, message)
      await send(message)
      log.info(`Sent one ${message.kind} message`); void kept
      return answer(200, { ok: true })
    } catch (error) {
      if (error instanceof Refused) return answer(error.status, { message: error.message, booking: true })
      log.error(`A form message was not sent: ${reason(error)}`)
      return answer(502, { message: 'The message could not be sent.' })
    }
  }
  return { forms, demo }
}
