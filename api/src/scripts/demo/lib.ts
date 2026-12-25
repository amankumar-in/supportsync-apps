// What the demo filling shares: it runs the app in this process, signs in as the staff and asks the app's own routes, on a
// clock that walks from about ten weeks ago to now. So every record is made by the step that makes it in real use.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { FastifyInstance } from 'fastify';

export const state: { app: FastifyInstance; agency: string; slug: string; password: string; today: string; realNow: number; failures: Array<{ step: string; why: string }> } = { app: null as never, agency: '', slug: '', password: '', today: '', realNow: Date.now(), failures: [] };

export interface Person { key: string; id: string; name: string; email: string; role: string; headers: Record<string, string>; used: number }
export const who: Record<string, Person> = {};

export class Refused extends Error {}

/** The calendar day in California, `offset` days from today. */
export const day = (offset: number): string => new Date(Date.parse(`${state.today}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
export const weekend = (iso: string) => [0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());
/** The nearest working day at or before (or after) the offset. */
export const workday = (offset: number, step: -1 | 1 = -1): number => { while (weekend(day(offset))) offset += step; return offset; };

/** An hour of a California day as a moment. */
export function at(offset: number, hour: number, minute = 0): Date {
  const iso = day(offset);
  for (const utc of [7, 8]) {
    const t = new Date(`${iso}T00:00:00Z`); t.setUTCHours(hour + utc, minute);
    if (Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(t)) === hour) return t;
  }
  return new Date(`${iso}T${String(hour + 8).padStart(2, '0')}:00:00Z`);
}

let setClock: (ms: number) => void = () => undefined;
export async function bindClock() { setClock = (await import('../../lib/clock.js')).setClockOffset; }
/** Moves the app's clock to a moment of the past. Never past the real time. */
export function goTo(when: Date) { setClock(Math.min(when.getTime(), state.realNow - 60_000) - Date.now()); }
export function goNow() { setClock(0); }

async function signIn(p: Person) {
  const { now } = await import('../../lib/clock.js');
  const r = await state.app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: p.email, password: state.password }, headers: { 'x-forwarded-for': `10.1.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
  if (r.statusCode >= 300) throw new Refused(`${p.key} cannot sign in: ${r.statusCode} ${r.body.slice(0, 200)}`);
  p.headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': state.agency };
  p.used = now().getTime();
}

export async function call(as: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown, extra: Record<string, string> = {}): Promise<{ s: number; b: any }> {
  const p = who[as]!; const { now } = await import('../../lib/clock.js');
  // A screen left alone locks: after a few quiet minutes of the walking clock the person signs in again.
  if (Math.abs(now().getTime() - p.used) > 8 * 60_000) await signIn(p);
  p.used = now().getTime();
  let proved = false; let reasoned = false; let signedAgain = false;
  for (;;) {
    const r = await state.app.inject({ method, url, headers: { ...p.headers, ...extra }, ...(payload === undefined ? {} : { payload: payload as any }) });
    let b: any; try { b = r.json(); } catch { b = r.body; }
    if ((r.statusCode === 401 || r.statusCode === 423) && !signedAgain) { signedAgain = true; await signIn(p); continue; }
    if (b?.code === 'identity_needed' && !proved) { proved = true; await state.app.inject({ method: 'POST', url: '/api/security/signing/check', headers: p.headers, payload: { secret: state.password } }); continue; }
    if (b?.code === 'opening_reason' && !reasoned) { reasoned = true; extra = { ...extra, 'x-restricted-open': encodeURIComponent(JSON.stringify({ reason: 'treatment' })) }; continue; }
    const { idle } = await import('../../modules/workflow/runtime.js'); await idle();
    return { s: r.statusCode, b };
  }
}
export async function ok(as: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown): Promise<any> {
  const r = await call(as, method, url, payload);
  if (r.s >= 300) throw new Refused(`${as} ${method} ${url}: ${r.s} ${JSON.stringify(r.b).slice(0, 400)}`);
  return r.b;
}
export const act = (as: string, name: string, input: unknown) => ok(as, 'POST', `/api/actions/${name}`, input);
export const make = async (as: string, object: string, data: Record<string, unknown>): Promise<any> => { const r = await ok(as, 'POST', `/api/o/${object}`, data); return r.record ?? r; };
export const patch = (as: string, object: string, id: string, data: Record<string, unknown>) => ok(as, 'PATCH', `/api/o/${object}/${id}`, data);
export const find = async (as: string, object: string, field: string, value: unknown): Promise<any[]> => (await ok(as, 'POST', `/api/o/${object}/query`, { filters: [{ field, op: 'eq', value }] })).records;

/** A step that may fail without ending the filling: what was refused is listed at the end. */
export async function attempt<T>(step: string, run: () => Promise<T>): Promise<T | undefined> {
  const began = Date.now();
  try { return await run(); } catch (error) { state.failures.push({ step, why: (error as Error).message }); return undefined; }
  finally { if (process.env.DEMO_TRACE) console.log(`T ${Date.now() - began} ${step.split(' ')[0]}`); }
}

export async function upload(as: string, fields: Record<string, string>, name: string, bytes: Buffer, type: string): Promise<any> {
  const bd = 'demo-boundary-7f3a';
  const head = Object.entries(fields).map(([k, v]) => `--${bd}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('') + `--${bd}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`;
  const body = Buffer.concat([Buffer.from(head), bytes, Buffer.from(`\r\n--${bd}--\r\n`)]);
  const r = await call(as, 'POST', '/api/documents/upload', body, { 'content-type': `multipart/form-data; boundary=${bd}` });
  if (r.s >= 300 || !r.b.results?.[0]?.document) throw new Refused(`${as} upload ${name}: ${r.s} ${JSON.stringify(r.b).slice(0, 300)}`);
  return r.b.results[0].document;
}

/** A one-page PDF with the lines of a paper, so that an opened file has something to read. */
export async function paper(title: string, lines: string[]): Promise<Buffer> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create(); const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText(title, { x: 56, y: 730, size: 16, font: bold });
  lines.forEach((l, i) => page.drawText(l, { x: 56, y: 700 - i * 18, size: 11, font }));
  return Buffer.from(await doc.save());
}
