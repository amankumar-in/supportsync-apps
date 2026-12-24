// Speech to text for video visits: a transcript of a recording, and live captions. Both exist to help write the visit
// note. Two sources: Whisper on the agency's own hardware (speech/server.py), where no outside service hears anything;
// and a simulator, which produces clearly marked test text that does NOT come from what was said and works only for
// an agency that holds no real members. An outside service would need a signed agreement and is not offered.
import { processorProblem, taggedProblem } from '../platform-console/processors.js';
import { tagsOfEvent } from './service.js';
import type { AgencyRow } from '../../lib/context.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { randomUUID } from 'node:crypto';
import { env } from '../../env.js';
import type { VisitSettings } from './settings.js';

/** One passage: where it starts and ends in the sound (seconds), who said it, in which language. */
export interface Segment { at: number; end?: number; speaker: string; role?: string | null; language?: string | null; text: string }
export interface SpeechAdapter {
  key: string; label: string; test: boolean;
  transcribe(audio: Buffer, mime: string, seconds: number | null, options?: { vocabulary?: string[]; language?: string }): Promise<Segment[]>;
}

const SIMULATED = 'Simulated transcript. No speech-to-text service is connected, so this text does not come from the recording.';
/** A made-up talk for trying the note draft: fictional people, marked in the first line, never what was said. */
const TALK: Array<['staff' | 'member', string]> = [
  ['staff', 'Thank you for making time today. How have you been since we last talked?'],
  ['member', 'Better than last month. I am sleeping about six hours, but I still wake up worried about the rent.'],
  ['staff', 'Did you hear back about the rental assistance application?'],
  ['member', 'They called on Tuesday. They need my last two pay stubs and I only have one.'],
  ['staff', 'I can help you ask your employer for the second one. Shall we write that request together this week?'],
  ['member', 'Yes, please. Thursday works for me.'],
  ['staff', 'How is it going with your blood pressure medicine?'],
  ['member', 'I missed it twice this week. I forget when I leave early for work.'],
  ['staff', 'Would a pill box next to your keys help? We could also set a reminder on your phone.'],
  ['member', 'The pill box is a good idea. I will try that.'],
  ['staff', 'And the ride to the clinic on the twelfth, is that arranged?'],
  ['member', 'No, not yet. The bus takes almost two hours.'],
  ['staff', 'I will call the health plan about a ride and tell you by Friday.'],
  ['member', 'Thank you. That would take a lot off my mind.'],
];
export const simulator: SpeechAdapter = {
  key: 'simulator', label: 'Simulator (test text)', test: true,
  transcribe: async (_audio, _mime, seconds) => { const step = Math.max(1, (seconds ?? 60) / (TALK.length + 1)); return [
    { at: 0, end: Math.floor(step), speaker: 'Simulator', role: null, language: 'en', text: SIMULATED },
    ...TALK.map(([role, text], i) => ({ at: Math.floor((i + 1) * step), end: Math.floor((i + 2) * step), speaker: role === 'staff' ? 'Staff' : 'Member', role, language: 'en', text })),
  ]; },
};

// ---- Whisper on the agency's own hardware (speech/server.py). No outside service hears anything. ----

interface WhisperAnswer { text: string; segments: Array<{ start: number; end: number; text: string; language?: string | null }>; language: string | null; seconds: number; model: string | null; device: string | null; compute: string | null; waited_ms: number; took_ms: number }
/** Set up when the server has the shared secret. The service is then reached directly (SPEECH_URL) or collects its work itself. */
export const selfHostedConfigured = (): boolean => Boolean(env.SPEECH_TOKEN);

// ---- Work the service collects ----
// The machine with the GPU may not be reachable from this server (a different network, or a virtual machine cut off
// from its host). Then the service connects out to this server instead: it asks for the next piece of sound, turns it
// into words, and posts them back. Live captions are handed out before post-call transcripts.
interface Job { id: string; kind: 'live' | 'final'; audio: Buffer; mime: string; language: string; prompt: string; holder: string | null; timer: NodeJS.Timeout; resolve: (answer: WhisperAnswer) => void; reject: (error: Error) => void }
interface Waiter { holder: string; kinds: Set<string>; give: (job: Job | null) => void; timer: NodeJS.Timeout; gone: () => boolean }
const jobs = new Map<string, Job>();
const idle: Waiter[] = [];
let worker: { seen: number; status: Record<string, unknown> } | null = null;
const WORKER_FRESH_MS = 90_000;
export const workerConnected = (): boolean => Boolean(worker && Date.now() - worker.seen < WORKER_FRESH_MS);

/** Hands a job to a collector that is waiting and still connected. A collector whose connection dropped is skipped. */
function offer(job: Job): void {
  for (let at = 0; at < idle.length; at++) {
    const w = idle[at]!;
    if (!w.kinds.has(job.kind)) continue;
    idle.splice(at, 1); at -= 1; clearTimeout(w.timer);
    if (w.gone()) { w.give(null); continue; }
    job.holder = w.holder; w.give(job);
    return;
  }
}

function enqueue(kind: 'live' | 'final', audio: Buffer, mime: string, language: string, prompt: string, timeoutMs: number): Promise<WhisperAnswer> {
  return new Promise<WhisperAnswer>((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => { jobs.delete(id); reject(kind === 'live' ? new SpeechBusy() : new Error('The speech service did not finish in time.')); }, timeoutMs);
    timer.unref();
    const job: Job = { id, kind, audio, mime, language, prompt, holder: null, timer, resolve, reject };
    jobs.set(id, job);
    offer(job);
  });
}

/**
 * The service asks for work. Answers at once when something is waiting, otherwise after up to `waitMs` with nothing.
 * Each collector does one job at a time, so a collector that asks again while it still holds a job never received
 * it (the connection dropped on the way): that job goes back to the front.
 */
export function nextJob(kinds: string[], status: Record<string, unknown>, waitMs: number, gone: () => boolean = () => false, onClose?: (stop: () => void) => void): Promise<{ id: string; kind: string; language: string; mime: string; prompt: string; audio: Buffer } | null> {
  worker = { seen: Date.now(), status };
  const want = new Set(kinds.length ? kinds : ['live', 'final']);
  const holder = [...want].sort().join(',');
  for (const job of jobs.values()) if (job.holder === holder) job.holder = null;
  const out = (job: Job | null) => (job ? { id: job.id, kind: job.kind, language: job.language, mime: job.mime, prompt: job.prompt, audio: job.audio } : null);
  const waiting = [...jobs.values()].filter((j) => !j.holder && want.has(j.kind));
  const first = waiting.find((j) => j.kind === 'live') ?? waiting[0];
  if (first) { first.holder = holder; return Promise.resolve(out(first)); }
  return new Promise((resolve) => {
    const leave = () => { const i = idle.indexOf(entry); if (i >= 0) { idle.splice(i, 1); clearTimeout(entry.timer); resolve(null); } };
    const entry: Waiter = { holder, kinds: want, gone, give: (job) => resolve(out(job)), timer: setTimeout(() => { worker = { seen: Date.now(), status }; leave(); }, waitMs) };
    idle.push(entry);
    onClose?.(leave);
  });
}

/** The service posts the words for a piece of work (or says why it could not). */
export function finishJob(id: string, result: { error?: string } & Partial<WhisperAnswer>): boolean {
  const job = jobs.get(id);
  if (worker) worker.seen = Date.now();
  if (!job) return false;
  jobs.delete(id); clearTimeout(job.timer);
  if (result.error) job.reject(result.error === 'busy' ? new SpeechBusy() : new Error(String(result.error).slice(0, 300)));
  else job.resolve({ text: String(result.text ?? ''), segments: Array.isArray(result.segments) ? result.segments : [], language: result.language ?? null, seconds: Number(result.seconds ?? 0), model: result.model ?? null, device: result.device ?? null, compute: result.compute ?? null, waited_ms: Number(result.waited_ms ?? 0), took_ms: Number(result.took_ms ?? 0) });
  return true;
}

/** The agency's own words, as the hint a speech model reads before it listens. It takes about 400 letters. */
const promptOf = (words: string[] | undefined): string => { let out = ''; for (const w of words ?? []) { if (out.length + w.length > 390) break; out += out ? `, ${w}` : w; } return out; };

async function whisper(kind: 'live' | 'final', audio: Buffer, mime: string, options: { language?: string; vocabulary?: string[]; maxWaitSeconds: number; timeoutMs: number }): Promise<WhisperAnswer> {
  if (!selfHostedConfigured()) throw new Error('The speech service is not set up on this server.');
  const prompt = promptOf(options.vocabulary);
  if (!env.SPEECH_URL) {
    if (!workerConnected()) throw new Error('The speech service is not connected.');
    return enqueue(kind, audio, mime || 'application/octet-stream', options.language ?? 'auto', prompt, kind === 'live' ? 20_000 : options.timeoutMs);
  }
  const address = new URL('/v1/transcribe', env.SPEECH_URL);
  address.searchParams.set('kind', kind);
  address.searchParams.set('language', options.language ?? 'auto');
  address.searchParams.set('max_wait', String(options.maxWaitSeconds));
  if (prompt) address.searchParams.set('prompt', prompt);
  const response = await fetch(address, { method: 'POST', headers: { authorization: `Bearer ${env.SPEECH_TOKEN}`, 'content-type': mime || 'application/octet-stream' }, body: new Uint8Array(audio), signal: AbortSignal.timeout(options.timeoutMs) });
  if (response.status === 429) throw new SpeechBusy();
  if (!response.ok) throw new Error(`The speech service answered ${response.status}.`);
  return (await response.json()) as WhisperAnswer;
}
/** The service is working on something else and this request waited too long. */
export class SpeechBusy extends Error { constructor() { super('The speech service is busy.'); } }

export const selfHosted: SpeechAdapter = {
  key: 'self_hosted', label: 'Self-hosted Whisper', test: false,
  // A recording has every voice in one sound, so the lines carry no speaker name; `withSpeakers` adds the names from what each device heard.
  transcribe: async (audio, mime, _seconds, options) => { const heard = await whisper('final', audio, mime, { ...options, maxWaitSeconds: 3600, timeoutMs: 4 * 3600_000 }); return heard.segments.map((s) => ({ at: Math.round(s.start), end: Math.round(s.end), speaker: '', language: s.language ?? heard.language, text: s.text })); },
};

/** One person's stretch of speech (16 kHz mono 16-bit PCM) into words, for live captions. Null when nothing was said. */
export async function transcribeLive(pcm: Buffer, language: string, vocabulary: string[] = []): Promise<{ text: string; language: string | null; tookMs: number } | null> {
  const answer = await whisper('live', pcm, 'audio/l16;rate=16000', { language, vocabulary, maxWaitSeconds: 8, timeoutMs: 30_000 });
  const text = answer.text.trim();
  return text ? { text, language: answer.language, tookMs: answer.took_ms } : null;
}

/** What the service says about itself, for the settings screen. Never throws. */
export async function speechHealth(): Promise<{ configured: boolean; ok: boolean; detail: Record<string, unknown> | null; error: string | null }> {
  if (!selfHostedConfigured()) return { configured: false, ok: false, detail: null, error: null };
  if (!env.SPEECH_URL) {
    return workerConnected() ? { configured: true, ok: true, detail: { ...worker!.status, waiting_here: [...jobs.values()].filter((j) => !j.holder).length }, error: null }
      : { configured: true, ok: false, detail: null, error: worker ? 'The speech service has not asked for work in the last minute.' : 'The speech service has not connected.' };
  }
  try {
    const response = await fetch(new URL('/health', env.SPEECH_URL), { headers: { authorization: `Bearer ${env.SPEECH_TOKEN}` }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { configured: true, ok: false, detail: null, error: `The speech service answered ${response.status}.` };
    return { configured: true, ok: true, detail: (await response.json()) as Record<string, unknown>, error: null };
  } catch (error) {
    return { configured: true, ok: false, detail: null, error: error instanceof Error ? error.message : 'The speech service could not be reached.' };
  }
}

/** The adapter this agency may use right now, or null. The simulator is refused for an agency with real members. */
export function speechAdapter(agency: AgencyRow, settings: VisitSettings): SpeechAdapter | null {
  if (settings.speechToText === 'self_hosted') return selfHostedConfigured() ? selfHosted : null;
  return settings.speechToText === 'simulator' && isFictionalOnly(agency) ? simulator : null;
}
export const speechStatus = (agency: AgencyRow, settings: VisitSettings) => { const a = speechAdapter(agency, settings); return a ? { connected: true, test: a.test, label: a.label } : { connected: false, test: false, label: 'Not connected' }; };

/** A source of live captions. With the simulator these are numbered test lines, not what anyone said. */
/** Why this visit's speech may not go to the speech service: the service is not approved for members' information, or it keeps data outside California and the visit is about a sensitive service. */
export async function captionProblem(agency: AgencyRow, settings: VisitSettings, visit: { event_id: string }): Promise<string | null> {
  const a = speechAdapter(agency, settings); if (!a || a.test) return null;
  const problem = await processorProblem(agency, 'speech', a.key); if (problem) return problem;
  return await taggedProblem(agency, 'speech', a.key, await tagsOfEvent(agency.id, visit.event_id)) ? 'Captions are not available in this visit.' : null;
}
export function captionSource(agency: AgencyRow, settings: VisitSettings): { label: string; test: boolean; line: (n: number) => string } | null {
  const a = speechAdapter(agency, settings);
  if (!a) return null;
  return { label: a.test ? 'Test caption' : 'Caption', test: a.test, line: (n) => (a.test ? `Test caption ${n}. No speech-to-text service is connected.` : '') };
}
