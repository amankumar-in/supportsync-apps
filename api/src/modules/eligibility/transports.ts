// How a 270 reaches a payer and the 271 comes back. One interface, four ways:
//   simulator  answers locally with fictional results (development, demos, tests)
//   stedi      Stedi clearinghouse, raw X12 endpoint (works with their free test keys and mock members)
//   caqh_core  CAQH CORE Connectivity Rule vC2.2.0 real-time SOAP, straight to a payer such as CenCal
//   manual     nothing is sent: staff look the member up on the payer's portal and record what they saw
// Sign-in details come from the environment only. They are never stored in the database or logged.
import { randomUUID } from 'node:crypto';
import { SimulatedTimeout, simulate271, type SimulatorScenario } from './simulator.js';

export const transportNames = ['simulator', 'stedi', 'caqh_core', 'manual'] as const;
export type TransportName = (typeof transportNames)[number];

export type TransportFailure = 'timeout' | 'network' | 'sign_in' | 'not_set_up' | 'payer_unavailable' | 'rejected' | 'unreadable' | 'too_many';

const failureMessages: Record<TransportFailure, string> = {
  timeout: 'The payer did not answer in time. Nothing is known about coverage from this check. Try again in a few minutes.',
  network: 'We could not reach the payer’s system. Check again in a few minutes.',
  sign_in: 'The payer’s system did not accept our sign-in. An administrator needs to check the connection details for this payer.',
  not_set_up: 'The electronic connection for this payer is not set up yet.',
  payer_unavailable: 'The payer’s system is not available right now. Try again in a few minutes.',
  rejected: 'The payer’s system rejected the request.',
  unreadable: 'The payer’s reply could not be read.',
  too_many: 'Too many checks are running at once. This one will be tried again shortly.',
};

export class TransportError extends Error {
  readonly retryable: boolean;
  constructor(readonly kind: TransportFailure, detail?: string, retryable?: boolean, readonly httpStatus?: number) {
    super(detail ? `${failureMessages[kind]} ${detail}` : failureMessages[kind]);
    this.retryable = retryable ?? ['timeout', 'network', 'payer_unavailable', 'too_many'].includes(kind);
  }
  /** Safe to show to staff. */
  get userMessage(): string { return this.message; }
}

export interface TransportRequest {
  x12: string;
  /** Starts at 1. */
  attempt: number;
  timeoutMs: number;
  /** Unique per attempt (CORE PayloadID). */
  payloadId: string;
  senderId: string;
  receiverId: string;
  endpoint?: string | null;
  /** Which form of the CORE envelope the payer takes. */
  coreForm?: 'soap' | 'mime';
  /** Names which environment variables hold this payer's sign-in, e.g. CENCAL reads ELIGIBILITY_CAQH_CENCAL_USERNAME. */
  credentialKey?: string | null;
  /** Our own record ID for the member; never a name, CIN or other identifier. */
  externalPatientId?: string | null;
  at: Date;
}

export interface TransportResponse {
  /** The 271, 999 or TA1 text. */
  x12: string;
  transport: TransportName;
  httpStatus?: number;
  /** IDs the far side gave this exchange, for support calls. */
  reference?: string;
  simulatorScenario?: SimulatorScenario;
}

export interface EligibilityTransport {
  name: TransportName;
  send(request: TransportRequest): Promise<TransportResponse>;
}

type Env = Record<string, string | undefined>;
export interface TransportDeps { fetch?: typeof fetch; env?: Env }

async function post(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; text: string; headers: Headers }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal, redirect: 'error' });
    return { status: response.status, text: await response.text(), headers: response.headers };
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw new TransportError('timeout');
    throw new TransportError('network');
  } finally {
    clearTimeout(timer);
  }
}

function httpsUrl(value: string | null | undefined, what: string): string {
  let url: URL;
  try { url = new URL(String(value ?? '')); } catch { throw new TransportError('not_set_up', `${what} is missing or not a valid web address.`, false); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new TransportError('not_set_up', `${what} must start with https://.`, false);
  return url.toString();
}

// ----- Simulator -----

export const simulatorTransport = (): EligibilityTransport => ({
  name: 'simulator',
  async send(request) {
    try {
      const { x12, scenario } = simulate271(request.x12, { attempt: request.attempt, at: request.at });
      return { x12, transport: 'simulator', simulatorScenario: scenario, reference: `simulator:${scenario}` };
    } catch (error) {
      if (error instanceof SimulatedTimeout) throw new TransportError('timeout');
      throw error;
    }
  },
});

// ----- Stedi (raw X12) -----

export const STEDI_RAW_X12_URL = 'https://healthcare.us.stedi.com/2024-04-01/change/medicalnetwork/eligibility/v3/raw-x12';

export function stediTransport(deps: TransportDeps = {}): EligibilityTransport {
  return {
    name: 'stedi',
    async send(request) {
      const env = deps.env ?? process.env;
      const key = env.STEDI_API_KEY;
      if (!key) throw new TransportError('not_set_up', 'The Stedi API key (STEDI_API_KEY) is not set on the server.', false);
      // The key only ever goes to Stedi's own address (or one set on the server), never to an address typed into a record.
      const url = httpsUrl(env.STEDI_ELIGIBILITY_URL || STEDI_RAW_X12_URL, 'The Stedi address');
      const body: Record<string, string> = { x12: request.x12 };
      if (request.externalPatientId) body.externalPatientId = request.externalPatientId;
      const { status, text, headers } = await post(deps.fetch ?? fetch, url, { method: 'POST', headers: { Authorization: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, request.timeoutMs);

      let json: { x12?: unknown; id?: unknown; message?: unknown; errors?: Array<{ code?: unknown; description?: unknown }> } = {};
      try { json = JSON.parse(text) as typeof json; } catch { /* not JSON */ }
      const reference = typeof json.id === 'string' ? json.id : headers.get('stedi-id') ?? undefined;
      // A payer rejection (AAA) still comes with a 271; let the parser explain it.
      if (typeof json.x12 === 'string' && json.x12.trim()) return { x12: json.x12, transport: 'stedi', httpStatus: status, reference };
      if (status === 401 || status === 403) throw new TransportError('sign_in', undefined, false, status);
      if (status === 429) throw new TransportError('too_many', undefined, true, status);
      if (status === 504) throw new TransportError('timeout', undefined, true, status);
      if (status >= 500) throw new TransportError('payer_unavailable', undefined, true, status);
      if (status >= 400) {
        const codes = (json.errors ?? []).map((e) => String(e.code ?? ''));
        const detail = (json.errors ?? []).map((e) => String(e.description ?? '')).filter(Boolean).join(' ') || (typeof json.message === 'string' ? json.message : '');
        if (codes.includes('42') || codes.includes('80')) throw new TransportError('payer_unavailable', undefined, true, status);
        throw new TransportError('rejected', detail.slice(0, 300), false, status);
      }
      throw new TransportError('unreadable', undefined, false, status);
    },
  };
}

// ----- CAQH CORE vC2.2.0 real-time SOAP -----

const xmlEscape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const xmlUnescape = (value: string) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');

export const CORE_NAMESPACE = 'http://www.caqh.org/SOAP/WSDL/CORERule2.2.0.xsd';
const WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd';
const WSU = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd';
const PASSWORD_TEXT = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText';

export interface CoreEnvelopeInput { x12: string; payloadId: string; at: Date; senderId: string; receiverId: string; username: string; password: string; payloadType?: string }

/** SOAP 1.2 envelope with a WS-Security username token and the 270 in a CDATA block, as the CORE rule lays out. */
export function buildCoreEnvelope(input: CoreEnvelopeInput): string {
  if (input.x12.includes(']]>')) throw new TransportError('rejected', 'The request contains characters that cannot be sent.', false);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<soapenv:Envelope xmlns:soapenv="http://www.w3.org/2003/05/soap-envelope" xmlns:cor="${CORE_NAMESPACE}">`,
    `<soapenv:Header>`,
    `<wsse:Security soapenv:mustUnderstand="true" xmlns:wsse="${WSSE}" xmlns:wsu="${WSU}">`,
    `<wsse:UsernameToken wsu:Id="UsernameToken-${xmlEscape(input.payloadId)}">`,
    `<wsse:Username>${xmlEscape(input.username)}</wsse:Username>`,
    `<wsse:Password Type="${PASSWORD_TEXT}">${xmlEscape(input.password)}</wsse:Password>`,
    `</wsse:UsernameToken>`,
    `</wsse:Security>`,
    `</soapenv:Header>`,
    `<soapenv:Body>`,
    `<cor:COREEnvelopeRealTimeRequest>`,
    `<PayloadType>${input.payloadType ?? 'X12_270_Request_005010X279A1'}</PayloadType>`,
    `<ProcessingMode>RealTime</ProcessingMode>`,
    `<PayloadID>${xmlEscape(input.payloadId)}</PayloadID>`,
    `<TimeStamp>${input.at.toISOString().replace(/\.\d{3}Z$/, 'Z')}</TimeStamp>`,
    `<SenderID>${xmlEscape(input.senderId)}</SenderID>`,
    `<ReceiverID>${xmlEscape(input.receiverId)}</ReceiverID>`,
    `<CORERuleVersion>2.2.0</CORERuleVersion>`,
    `<Payload><![CDATA[${input.x12}]]></Payload>`,
    `</cor:COREEnvelopeRealTimeRequest>`,
    `</soapenv:Body>`,
    `</soapenv:Envelope>`,
  ].join('');
}

/** The same fields as a multipart form, the other envelope of the CORE rule (section 4.2.1, field names as in 4.4). */
export function buildCoreForm(input: CoreEnvelopeInput, boundary: string): string {
  const fields: Array<[string, string]> = [['PayloadType', input.payloadType ?? 'X12_270_Request_005010X279A1'], ['ProcessingMode', 'RealTime'], ['PayloadID', input.payloadId], ['TimeStamp', input.at.toISOString().replace(/\.\d{3}Z$/, 'Z')],
    ['UserName', input.username], ['Password', input.password], ['SenderID', input.senderId], ['ReceiverID', input.receiverId], ['CORERuleVersion', '2.2.0'], ['Payload', input.x12]];
  return `${fields.map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${name === 'Payload' ? value : value.replace(/[\r\n]+/g, ' ')}\r\n`).join('')}--${boundary}--\r\n`;
}

/** Reads a multipart reply: each part by the name it gives itself. */
export function readCoreForm(body: string): CoreReply {
  const boundary = /^\s*--([^\r\n]+)/.exec(body)?.[1];
  const parts = new Map<string, string>();
  if (boundary) for (const part of body.split(`--${boundary}`)) {
    const at = part.search(/\r?\n\r?\n/); if (at < 0) continue;
    const name = /name="?([A-Za-z]+)"?/.exec(part.slice(0, at))?.[1]; if (name) parts.set(name, part.slice(at).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '').trim());
  }
  const get = (n: string) => parts.get(n) ?? '';
  return { payloadType: get('PayloadType'), payloadId: get('PayloadID'), errorCode: get('ErrorCode'), errorMessage: get('ErrorMessage'), payload: get('Payload'), fault: '' };
}

export interface CoreReply { payloadType: string; payloadId: string; errorCode: string; errorMessage: string; payload: string; fault: string }

/** Pulls the fields out of a CORE response whatever namespace prefixes the payer uses. */
export function readCoreEnvelope(xml: string): CoreReply {
  const field = (name: string): string => {
    const match = new RegExp(`<(?:[A-Za-z0-9_]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_]+:)?${name}>`).exec(xml);
    if (!match) return '';
    const inner = match[1]!.trim();
    const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(inner);
    return cdata ? cdata[1]! : xmlUnescape(inner);
  };
  const reason = field('Text') || field('faultstring');
  return { payloadType: field('PayloadType'), payloadId: field('PayloadID'), errorCode: field('ErrorCode'), errorMessage: field('ErrorMessage'), payload: field('Payload').trim(), fault: /<(?:[A-Za-z0-9_]+:)?Fault[\s>]/.test(xml) ? reason || 'The payer’s system reported a fault.' : '' };
}

export function caqhCredentials(env: Env, credentialKey?: string | null): { username: string; password: string } | null {
  const key = String(credentialKey ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const username = (key && env[`ELIGIBILITY_CAQH_${key}_USERNAME`]) || env.ELIGIBILITY_CAQH_USERNAME;
  const password = (key && env[`ELIGIBILITY_CAQH_${key}_PASSWORD`]) || env.ELIGIBILITY_CAQH_PASSWORD;
  return username && password ? { username, password } : null;
}

const credentialSlug = (credentialKey?: string | null) => String(credentialKey ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/**
 * Where the sign-in may be sent. An address set on the server (ELIGIBILITY_CAQH_<KEY>_URL) always wins.
 * An address typed on the payer record is used only when its host is on the server's approved list
 * (ELIGIBILITY_ALLOWED_HOSTS), so editing a payer can never redirect a password somewhere else.
 */
export function caqhEndpoint(env: Env, recordEndpoint?: string | null, credentialKey?: string | null): string {
  const key = credentialSlug(credentialKey);
  const fixed = (key && env[`ELIGIBILITY_CAQH_${key}_URL`]) || env.ELIGIBILITY_CAQH_URL;
  if (fixed) return httpsUrl(fixed, 'The payer’s eligibility address on the server');
  const url = httpsUrl(recordEndpoint, 'The payer’s eligibility address on the payer record');
  const allowed = (env.ELIGIBILITY_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(new URL(url).hostname.toLowerCase())) throw new TransportError('not_set_up', 'The payer’s eligibility address has not been approved on the server yet.', false);
  return url;
}

export function caqhCoreTransport(deps: TransportDeps = {}): EligibilityTransport {
  return {
    name: 'caqh_core',
    async send(request) {
      const env = deps.env ?? process.env;
      const url = caqhEndpoint(env, request.endpoint, request.credentialKey);
      const credentials = caqhCredentials(env, request.credentialKey);
      if (!credentials) throw new TransportError('not_set_up', 'The sign-in for this payer is not set on the server.', false);
      const fields = { x12: request.x12, payloadId: request.payloadId, at: request.at, senderId: request.senderId, receiverId: request.receiverId, ...credentials };
      const mime = request.coreForm === 'mime';
      const boundary = `core-${request.payloadId.replace(/[^A-Za-z0-9]/g, '')}`;
      const { status, text } = await post(deps.fetch ?? fetch, url, mime
        ? { method: 'POST', headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, Accept: 'multipart/form-data' }, body: buildCoreForm(fields, boundary) }
        : { method: 'POST', headers: { 'Content-Type': 'application/soap+xml; charset=UTF-8; action="RealTimeTransaction"', Accept: 'application/soap+xml, text/xml' }, body: buildCoreEnvelope(fields) }, request.timeoutMs);

      const reply = mime ? readCoreForm(text) : readCoreEnvelope(text);
      if (reply.payload && /^(ISA|ST|TA1)/.test(reply.payload)) return { x12: reply.payload, transport: 'caqh_core', httpStatus: status, reference: reply.payloadId || undefined };
      if (status === 401 || status === 403 || /Unauthori[sz]ed|UsernamePasswordInvalid|FailedAuthentication/i.test(`${reply.errorCode} ${reply.fault}`)) throw new TransportError('sign_in', undefined, false, status);
      if (/Receiver(?:Not)?Unavailable|ReceiverNotAvailable|Timeout/i.test(reply.errorCode) || status === 503 || status === 504) throw new TransportError('payer_unavailable', undefined, true, status);
      const detail = [reply.errorCode, reply.errorMessage || reply.fault].filter(Boolean).join(': ').slice(0, 300);
      if (status >= 500 && !detail) throw new TransportError('payer_unavailable', undefined, true, status);
      if (detail) throw new TransportError('rejected', `The payer said: ${detail}`, false, status);
      throw new TransportError('unreadable', undefined, false, status);
    },
  };
}

export function getTransport(name: TransportName, deps: TransportDeps = {}): EligibilityTransport {
  switch (name) {
    case 'simulator': return simulatorTransport();
    case 'stedi': return stediTransport(deps);
    case 'caqh_core': return caqhCoreTransport(deps);
    case 'manual': return { name: 'manual', send: async () => { throw new TransportError('not_set_up', 'This payer is checked by hand on its portal. Record what the portal showed.', false); } };
  }
}

export const isTransportName = (value: unknown): value is TransportName => typeof value === 'string' && (transportNames as readonly string[]).includes(value);

// ----- Retry with backoff -----

export interface RetryOptions {
  /** Total tries, including the first. */
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  timeoutMs: number;
  sleep?: (ms: number) => Promise<void>;
  /** Decides from the reply text whether the payer asked us to try again (AAA 42 or 80). */
  shouldRetryReply?: (x12: string) => boolean;
}

export interface SendOutcome { response: TransportResponse | null; error: TransportError | null; attempts: number }

/** Tries, waits 1x, 2x, 4x the base delay (plus a little randomness) and tries again while the payer is unavailable. */
export async function sendWithRetry(transport: EligibilityTransport, base: Omit<TransportRequest, 'attempt' | 'payloadId' | 'timeoutMs'>, options: RetryOptions): Promise<SendOutcome> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let last: SendOutcome = { response: null, error: null, attempts: 0 };
  for (let attempt = 1; attempt <= Math.max(1, options.attempts); attempt += 1) {
    try {
      const response = await transport.send({ ...base, attempt, payloadId: randomUUID(), timeoutMs: options.timeoutMs });
      last = { response, error: null, attempts: attempt };
      if (!options.shouldRetryReply?.(response.x12)) return last;
    } catch (error) {
      const failure = error instanceof TransportError ? error : new TransportError('unreadable', undefined, false);
      if (!(error instanceof TransportError)) console.error('Eligibility transport failed', transport.name, (error as Error).message);
      last = { response: null, error: failure, attempts: attempt };
      if (!failure.retryable) return last;
    }
    if (attempt < options.attempts) await sleep(Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** (attempt - 1)) + Math.floor(Math.random() * Math.min(250, options.baseDelayMs)));
  }
  return last;
}
