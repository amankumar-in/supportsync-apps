// How a 270 reaches a payer and the 271 comes back. One interface, four ways:
//   simulator  answers locally with fictional results (development, demos, tests)
//   stedi      Stedi clearinghouse, raw X12 endpoint (works with their free test keys and mock members)
//   caqh_core  CAQH CORE Connectivity Rule vC2.2.0 real-time SOAP, straight to a payer such as CenCal
//   manual     nothing is sent: staff look the member up on the payer's portal and record what they saw
// Sign-in details come from the environment only. They are never stored in the database or logged.
import { randomUUID } from 'node:crypto';
import { SimulatedTimeout, simulate271 } from './simulator.js';
export const transportNames = ['simulator', 'stedi', 'caqh_core', 'manual'];
const failureMessages = {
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
    kind;
    httpStatus;
    retryable;
    constructor(kind, detail, retryable, httpStatus) {
        super(detail ? `${failureMessages[kind]} ${detail}` : failureMessages[kind]);
        this.kind = kind;
        this.httpStatus = httpStatus;
        this.retryable = retryable ?? ['timeout', 'network', 'payer_unavailable', 'too_many'].includes(kind);
    }
    /** Safe to show to staff. */
    get userMessage() { return this.message; }
}
async function post(fetchImpl, url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetchImpl(url, { ...init, signal: controller.signal, redirect: 'error' });
        return { status: response.status, text: await response.text(), headers: response.headers };
    }
    catch (error) {
        if (error.name === 'AbortError')
            throw new TransportError('timeout');
        throw new TransportError('network');
    }
    finally {
        clearTimeout(timer);
    }
}
function httpsUrl(value, what) {
    let url;
    try {
        url = new URL(String(value ?? ''));
    }
    catch {
        throw new TransportError('not_set_up', `${what} is missing or not a valid web address.`, false);
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local)
        throw new TransportError('not_set_up', `${what} must start with https://.`, false);
    return url.toString();
}
// ----- Simulator -----
export const simulatorTransport = () => ({
    name: 'simulator',
    async send(request) {
        try {
            const { x12, scenario } = simulate271(request.x12, { attempt: request.attempt, at: request.at });
            return { x12, transport: 'simulator', simulatorScenario: scenario, reference: `simulator:${scenario}` };
        }
        catch (error) {
            if (error instanceof SimulatedTimeout)
                throw new TransportError('timeout');
            throw error;
        }
    },
});
// ----- Stedi (raw X12) -----
export const STEDI_RAW_X12_URL = 'https://healthcare.us.stedi.com/2024-04-01/change/medicalnetwork/eligibility/v3/raw-x12';
export function stediTransport(deps = {}) {
    return {
        name: 'stedi',
        async send(request) {
            const env = deps.env ?? process.env;
            const key = env.STEDI_API_KEY;
            if (!key)
                throw new TransportError('not_set_up', 'The Stedi API key (STEDI_API_KEY) is not set on the server.', false);
            // The key only ever goes to Stedi's own address (or one set on the server), never to an address typed into a record.
            const url = httpsUrl(env.STEDI_ELIGIBILITY_URL || STEDI_RAW_X12_URL, 'The Stedi address');
            const body = { x12: request.x12 };
            if (request.externalPatientId)
                body.externalPatientId = request.externalPatientId;
            const { status, text, headers } = await post(deps.fetch ?? fetch, url, { method: 'POST', headers: { Authorization: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, request.timeoutMs);
            let json = {};
            try {
                json = JSON.parse(text);
            }
            catch { /* not JSON */ }
            const reference = typeof json.id === 'string' ? json.id : headers.get('stedi-id') ?? undefined;
            // A payer rejection (AAA) still comes with a 271; let the parser explain it.
            if (typeof json.x12 === 'string' && json.x12.trim())
                return { x12: json.x12, transport: 'stedi', httpStatus: status, reference };
            if (status === 401 || status === 403)
                throw new TransportError('sign_in', undefined, false, status);
            if (status === 429)
                throw new TransportError('too_many', undefined, true, status);
            if (status === 504)
                throw new TransportError('timeout', undefined, true, status);
            if (status >= 500)
                throw new TransportError('payer_unavailable', undefined, true, status);
            if (status >= 400) {
                const codes = (json.errors ?? []).map((e) => String(e.code ?? ''));
                const detail = (json.errors ?? []).map((e) => String(e.description ?? '')).filter(Boolean).join(' ') || (typeof json.message === 'string' ? json.message : '');
                if (codes.includes('42') || codes.includes('80'))
                    throw new TransportError('payer_unavailable', undefined, true, status);
                throw new TransportError('rejected', detail.slice(0, 300), false, status);
            }
            throw new TransportError('unreadable', undefined, false, status);
        },
    };
}
// ----- CAQH CORE vC2.2.0 real-time SOAP -----
const xmlEscape = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const xmlUnescape = (value) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
export const CORE_NAMESPACE = 'http://www.caqh.org/SOAP/WSDL/CORERule2.2.0.xsd';
const WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd';
const WSU = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd';
const PASSWORD_TEXT = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText';
/** SOAP 1.2 envelope with a WS-Security username token and the 270 in a CDATA block, as the CORE rule lays out. */
export function buildCoreEnvelope(input) {
    if (input.x12.includes(']]>'))
        throw new TransportError('rejected', 'The request contains characters that cannot be sent.', false);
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
/** Pulls the fields out of a CORE response whatever namespace prefixes the payer uses. */
export function readCoreEnvelope(xml) {
    const field = (name) => {
        const match = new RegExp(`<(?:[A-Za-z0-9_]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_]+:)?${name}>`).exec(xml);
        if (!match)
            return '';
        const inner = match[1].trim();
        const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(inner);
        return cdata ? cdata[1] : xmlUnescape(inner);
    };
    const reason = field('Text') || field('faultstring');
    return { payloadType: field('PayloadType'), payloadId: field('PayloadID'), errorCode: field('ErrorCode'), errorMessage: field('ErrorMessage'), payload: field('Payload').trim(), fault: /<(?:[A-Za-z0-9_]+:)?Fault[\s>]/.test(xml) ? reason || 'The payer’s system reported a fault.' : '' };
}
export function caqhCredentials(env, credentialKey) {
    const key = String(credentialKey ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const username = (key && env[`ELIGIBILITY_CAQH_${key}_USERNAME`]) || env.ELIGIBILITY_CAQH_USERNAME;
    const password = (key && env[`ELIGIBILITY_CAQH_${key}_PASSWORD`]) || env.ELIGIBILITY_CAQH_PASSWORD;
    return username && password ? { username, password } : null;
}
const credentialSlug = (credentialKey) => String(credentialKey ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
/**
 * Where the sign-in may be sent. An address set on the server (ELIGIBILITY_CAQH_<KEY>_URL) always wins.
 * An address typed on the payer record is used only when its host is on the server's approved list
 * (ELIGIBILITY_ALLOWED_HOSTS), so editing a payer can never redirect a password somewhere else.
 */
export function caqhEndpoint(env, recordEndpoint, credentialKey) {
    const key = credentialSlug(credentialKey);
    const fixed = (key && env[`ELIGIBILITY_CAQH_${key}_URL`]) || env.ELIGIBILITY_CAQH_URL;
    if (fixed)
        return httpsUrl(fixed, 'The payer’s eligibility address on the server');
    const url = httpsUrl(recordEndpoint, 'The payer’s eligibility address on the payer record');
    const allowed = (env.ELIGIBILITY_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (!allowed.includes(new URL(url).hostname.toLowerCase()))
        throw new TransportError('not_set_up', 'The payer’s eligibility address has not been approved on the server yet.', false);
    return url;
}
export function caqhCoreTransport(deps = {}) {
    return {
        name: 'caqh_core',
        async send(request) {
            const env = deps.env ?? process.env;
            const url = caqhEndpoint(env, request.endpoint, request.credentialKey);
            const credentials = caqhCredentials(env, request.credentialKey);
            if (!credentials)
                throw new TransportError('not_set_up', 'The sign-in for this payer is not set on the server.', false);
            const envelope = buildCoreEnvelope({ x12: request.x12, payloadId: request.payloadId, at: request.at, senderId: request.senderId, receiverId: request.receiverId, ...credentials });
            const { status, text } = await post(deps.fetch ?? fetch, url, { method: 'POST', headers: { 'Content-Type': 'application/soap+xml; charset=UTF-8; action="RealTimeTransaction"', Accept: 'application/soap+xml, text/xml' }, body: envelope }, request.timeoutMs);
            const reply = readCoreEnvelope(text);
            if (reply.payload && /^(ISA|ST|TA1)/.test(reply.payload))
                return { x12: reply.payload, transport: 'caqh_core', httpStatus: status, reference: reply.payloadId || undefined };
            if (status === 401 || status === 403 || /Unauthori[sz]ed|UsernamePasswordInvalid|FailedAuthentication/i.test(`${reply.errorCode} ${reply.fault}`))
                throw new TransportError('sign_in', undefined, false, status);
            if (/Receiver(?:Not)?Unavailable|ReceiverNotAvailable|Timeout/i.test(reply.errorCode) || status === 503 || status === 504)
                throw new TransportError('payer_unavailable', undefined, true, status);
            const detail = [reply.errorCode, reply.errorMessage || reply.fault].filter(Boolean).join(': ').slice(0, 300);
            if (status >= 500 && !detail)
                throw new TransportError('payer_unavailable', undefined, true, status);
            if (detail)
                throw new TransportError('rejected', `The payer said: ${detail}`, false, status);
            throw new TransportError('unreadable', undefined, false, status);
        },
    };
}
export function getTransport(name, deps = {}) {
    switch (name) {
        case 'simulator': return simulatorTransport();
        case 'stedi': return stediTransport(deps);
        case 'caqh_core': return caqhCoreTransport(deps);
        case 'manual': return { name: 'manual', send: async () => { throw new TransportError('not_set_up', 'This payer is checked by hand on its portal. Record what the portal showed.', false); } };
    }
}
export const isTransportName = (value) => typeof value === 'string' && transportNames.includes(value);
/** Tries, waits 1x, 2x, 4x the base delay (plus a little randomness) and tries again while the payer is unavailable. */
export async function sendWithRetry(transport, base, options) {
    const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    let last = { response: null, error: null, attempts: 0 };
    for (let attempt = 1; attempt <= Math.max(1, options.attempts); attempt += 1) {
        try {
            const response = await transport.send({ ...base, attempt, payloadId: randomUUID(), timeoutMs: options.timeoutMs });
            last = { response, error: null, attempts: attempt };
            if (!options.shouldRetryReply?.(response.x12))
                return last;
        }
        catch (error) {
            const failure = error instanceof TransportError ? error : new TransportError('unreadable', undefined, false);
            if (!(error instanceof TransportError))
                console.error('Eligibility transport failed', transport.name, error.message);
            last = { response: null, error: failure, attempts: attempt };
            if (!failure.retryable)
                return last;
        }
        if (attempt < options.attempts)
            await sleep(Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** (attempt - 1)) + Math.floor(Math.random() * Math.min(250, options.baseDelayMs)));
    }
    return last;
}
