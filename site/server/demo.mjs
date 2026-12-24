// Free times for a demo, taken from the booking page of our own app, and bookings made there. The browser only talks to this server.
// APP_API is the address of the app's server. Without it, or while the app does not answer, the page keeps its request form.
const PAGE = '/api/public/booking/supportsync/demo'

/** What the app said no to, in its own words for the visitor. Anything else that goes wrong is "the app does not answer". */
export class Refused extends Error { constructor(status, message) { super(message); this.status = status } }

/** The app keeps US numbers of ten digits. Any other number, or an extension, is told in the words of the message. */
const usPhone = (phone) => /^(?:\+?1\D*)?(\(?[2-9]\d\d\D{0,2}[2-9]\d\d\D?\d{4})(?:\D|$)/.exec(phone)?.[1] ?? ''

export function createApp({ env, fetch: call }) {
  const base = env.APP_API?.trim().replace(/\/+$/, '')
  const ask = async (path, { visitor, body, ms = 6_000 } = {}) => {
    const response = await call(base + path, {
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(ms),
      headers: { accept: 'application/json', ...(visitor ? { 'x-forwarded-for': visitor } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json().catch(() => null)
    if (response.ok && data) return data
    if ([400, 409, 429].includes(response.status) && typeof data?.message === 'string') throw new Refused(response.status, data.message)
    throw new Error(`The app answered ${response.status}`)
  }
  let labels = new Map()
  return {
    on: Boolean(base),
    /** The questions of the booking page and whether it asks for an emailed code. */
    async open(visitor) {
      const { page } = await ask(PAGE, { visitor, ms: 4_000 })
      labels = new Map(page.questions.map((q) => [q.key, q.label]))
      return { questions: page.questions.map(({ key, label, type, required, options, before }) => ({ key, label, type, required, options, before })), code: page.verify_contact, note: page.privacy_note }
    },
    /** The open times for these answers. No type: the visitor leaves their details instead. */
    async times(visitor, { answers, from, to }) {
      const way = await ask(`${PAGE}/screen`, { visitor, body: { answers } })
      const [type] = way.appointment_type_ids
      if (way.to !== 'times' || !type) return { type: null }
      const { slots, duration_minutes: minutes } = await ask(`${PAGE}/slots?${new URLSearchParams({ type, from, to })}`, { visitor })
      return { type, minutes, starts: slots.map((slot) => slot.start) }
    },
    code: (visitor, email) => ask(`${PAGE}/code`, { visitor, body: { email } }),
    book: (visitor, { facts, start, type, code, answers, zone }) => ask(`${PAGE}/book`, {
      visitor, ms: 12_000,
      body: { appointment_type_id: type, start, code, answers, time_zone: zone, first_name: facts.first_name, last_name: facts.last_name, email: facts.email, ...(usPhone(facts.phone) ? { phone: usPhone(facts.phone) } : {}), organization: facts.company, campaign: { page: '/book-a-demo/' } },
    }),
    /** The app takes shorter names than our form. The email holds them whole. */
    message(visitor, record) {
      const phone = usPhone(record.phone); const whole = record.phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') === phone.replace(/\D/g, '')
      const need = whole ? record.need : [record.need.slice(0, 3700), `Phone: ${record.phone}`].filter(Boolean).join('\n')
      return ask('/api/public/website/messages', { visitor, body: { ...record, phone, need, first_name: record.first_name.slice(0, 80), last_name: record.last_name.slice(0, 80), job_title: record.job_title.slice(0, 120) } })
    },
    /** The answers as lines a person can read. */
    said: (answers) => Object.entries(answers).map(([key, value]) => [labels.get(key) ?? key, Array.isArray(value) ? value.join(', ') : value]).filter(([, value]) => value).map(([label, value]) => `${label.replace(/[:?]?$/, (end) => (end === '?' ? '?' : ':'))} ${value}`),
  }
}
