import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { randomUUID } from 'node:crypto';
import { env } from '../../env.js';
const SIMULATED = 'Simulated transcript. No speech-to-text service is connected, so this text does not come from the recording.';
export const simulator = {
    key: 'simulator', label: 'Simulator (test text)', test: true,
    transcribe: async (_audio, _mime, seconds) => [
        { at: 0, speaker: 'Simulator', text: SIMULATED },
        { at: Math.min(5, seconds ?? 5), speaker: 'Simulator', text: `The recording is ${seconds ?? 0} seconds long. Connect a speech-to-text service to get its words.` },
    ],
};
/** Set up when the server has the shared secret. The service is then reached directly (SPEECH_URL) or collects its work itself. */
export const selfHostedConfigured = () => Boolean(env.SPEECH_TOKEN);
const jobs = new Map();
const idle = [];
let worker = null;
const WORKER_FRESH_MS = 90_000;
export const workerConnected = () => Boolean(worker && Date.now() - worker.seen < WORKER_FRESH_MS);
/** Hands a job to a collector that is waiting and still connected. A collector whose connection dropped is skipped. */
function offer(job) {
    for (let at = 0; at < idle.length; at++) {
        const w = idle[at];
        if (!w.kinds.has(job.kind))
            continue;
        idle.splice(at, 1);
        at -= 1;
        clearTimeout(w.timer);
        if (w.gone()) {
            w.give(null);
            continue;
        }
        job.holder = w.holder;
        w.give(job);
        return;
    }
}
function enqueue(kind, audio, mime, language, timeoutMs) {
    return new Promise((resolve, reject) => {
        const id = randomUUID();
        const timer = setTimeout(() => { jobs.delete(id); reject(kind === 'live' ? new SpeechBusy() : new Error('The speech service did not finish in time.')); }, timeoutMs);
        timer.unref();
        const job = { id, kind, audio, mime, language, holder: null, timer, resolve, reject };
        jobs.set(id, job);
        offer(job);
    });
}
/**
 * The service asks for work. Answers at once when something is waiting, otherwise after up to `waitMs` with nothing.
 * Each collector does one job at a time, so a collector that asks again while it still holds a job never received
 * it (the connection dropped on the way): that job goes back to the front.
 */
export function nextJob(kinds, status, waitMs, gone = () => false, onClose) {
    worker = { seen: Date.now(), status };
    const want = new Set(kinds.length ? kinds : ['live', 'final']);
    const holder = [...want].sort().join(',');
    for (const job of jobs.values())
        if (job.holder === holder)
            job.holder = null;
    const out = (job) => (job ? { id: job.id, kind: job.kind, language: job.language, mime: job.mime, audio: job.audio } : null);
    const waiting = [...jobs.values()].filter((j) => !j.holder && want.has(j.kind));
    const first = waiting.find((j) => j.kind === 'live') ?? waiting[0];
    if (first) {
        first.holder = holder;
        return Promise.resolve(out(first));
    }
    return new Promise((resolve) => {
        const leave = () => { const i = idle.indexOf(entry); if (i >= 0) {
            idle.splice(i, 1);
            clearTimeout(entry.timer);
            resolve(null);
        } };
        const entry = { holder, kinds: want, gone, give: (job) => resolve(out(job)), timer: setTimeout(() => { worker = { seen: Date.now(), status }; leave(); }, waitMs) };
        idle.push(entry);
        onClose?.(leave);
    });
}
/** The service posts the words for a piece of work (or says why it could not). */
export function finishJob(id, result) {
    const job = jobs.get(id);
    if (worker)
        worker.seen = Date.now();
    if (!job)
        return false;
    jobs.delete(id);
    clearTimeout(job.timer);
    if (result.error)
        job.reject(result.error === 'busy' ? new SpeechBusy() : new Error(String(result.error).slice(0, 300)));
    else
        job.resolve({ text: String(result.text ?? ''), segments: Array.isArray(result.segments) ? result.segments : [], language: result.language ?? null, seconds: Number(result.seconds ?? 0), model: result.model ?? null, device: result.device ?? null, compute: result.compute ?? null, waited_ms: Number(result.waited_ms ?? 0), took_ms: Number(result.took_ms ?? 0) });
    return true;
}
async function whisper(kind, audio, mime, options) {
    if (!selfHostedConfigured())
        throw new Error('The speech service is not set up on this server.');
    if (!env.SPEECH_URL) {
        if (!workerConnected())
            throw new Error('The speech service is not connected.');
        return enqueue(kind, audio, mime || 'application/octet-stream', options.language ?? 'auto', kind === 'live' ? 20_000 : options.timeoutMs);
    }
    const address = new URL('/v1/transcribe', env.SPEECH_URL);
    address.searchParams.set('kind', kind);
    address.searchParams.set('language', options.language ?? 'auto');
    address.searchParams.set('max_wait', String(options.maxWaitSeconds));
    const response = await fetch(address, { method: 'POST', headers: { authorization: `Bearer ${env.SPEECH_TOKEN}`, 'content-type': mime || 'application/octet-stream' }, body: new Uint8Array(audio), signal: AbortSignal.timeout(options.timeoutMs) });
    if (response.status === 429)
        throw new SpeechBusy();
    if (!response.ok)
        throw new Error(`The speech service answered ${response.status}.`);
    return (await response.json());
}
/** The service is working on something else and this request waited too long. */
export class SpeechBusy extends Error {
    constructor() { super('The speech service is busy.'); }
}
export const selfHosted = {
    key: 'self_hosted', label: 'Self-hosted Whisper', test: false,
    // A recording has every voice in one sound, so the lines carry no speaker name.
    transcribe: async (audio, mime) => (await whisper('final', audio, mime, { maxWaitSeconds: 3600, timeoutMs: 4 * 3600_000 })).segments.map((s) => ({ at: Math.round(s.start), speaker: '', text: s.text })),
};
/** One person's stretch of speech (16 kHz mono 16-bit PCM) into words, for live captions. Null when nothing was said. */
export async function transcribeLive(pcm, language) {
    const answer = await whisper('live', pcm, 'audio/l16;rate=16000', { language, maxWaitSeconds: 8, timeoutMs: 30_000 });
    const text = answer.text.trim();
    return text ? { text, language: answer.language, tookMs: answer.took_ms } : null;
}
/** What the service says about itself, for the settings screen. Never throws. */
export async function speechHealth() {
    if (!selfHostedConfigured())
        return { configured: false, ok: false, detail: null, error: null };
    if (!env.SPEECH_URL) {
        return workerConnected() ? { configured: true, ok: true, detail: { ...worker.status, waiting_here: [...jobs.values()].filter((j) => !j.holder).length }, error: null }
            : { configured: true, ok: false, detail: null, error: worker ? 'The speech service has not asked for work in the last minute.' : 'The speech service has not connected.' };
    }
    try {
        const response = await fetch(new URL('/health', env.SPEECH_URL), { headers: { authorization: `Bearer ${env.SPEECH_TOKEN}` }, signal: AbortSignal.timeout(8000) });
        if (!response.ok)
            return { configured: true, ok: false, detail: null, error: `The speech service answered ${response.status}.` };
        return { configured: true, ok: true, detail: (await response.json()), error: null };
    }
    catch (error) {
        return { configured: true, ok: false, detail: null, error: error instanceof Error ? error.message : 'The speech service could not be reached.' };
    }
}
/** The adapter this agency may use right now, or null. The simulator is refused for an agency with real members. */
export function speechAdapter(agency, settings) {
    if (settings.speechToText === 'self_hosted')
        return selfHostedConfigured() ? selfHosted : null;
    return settings.speechToText === 'simulator' && isFictionalOnly(agency) ? simulator : null;
}
export const speechStatus = (agency, settings) => { const a = speechAdapter(agency, settings); return a ? { connected: true, test: a.test, label: a.label } : { connected: false, test: false, label: 'Not connected' }; };
/** A source of live captions. With the simulator these are numbered test lines, not what anyone said. */
export function captionSource(agency, settings) {
    const a = speechAdapter(agency, settings);
    if (!a)
        return null;
    return { label: a.test ? 'Test caption' : 'Caption', test: a.test, line: (n) => (a.test ? `Test caption ${n}. No speech-to-text service is connected.` : '') };
}
