// Who read and approved the Spanish of the product (NFR-180 to 189, COMP-013). The words stand beside the code; the build collects them in texts.json (scripts/member-texts.ts). A part is in Spanish at a real agency only
// while exactly its present words were read by a named, qualified person and then approved. A changed word, English or Spanish, gives the part another fingerprint: members read it in English until it is approved again.
// Corrections go back to the words in the code with the next version and close by themselves. Precedent: the review and approval steps of translation management (Phrase, Crowdin).
import { createHash } from 'node:crypto';
import { query, transaction } from '../../db/client.js';
import { across, scopeNow } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { glossaryProblems } from './glossary.js';
import { PART_KEYS, PARTS, type Part } from './parts.js';
import all from './texts.json' with { type: 'json' };

export interface Text { key: string; part: Part; en: string; es: string; critical?: boolean; file: string }
const TEXTS = all as Text[];
export const textsOf = (part: Part): Text[] => TEXTS.filter((t) => t.part === part);
/** A short name for exactly these words. */
export const fingerprintOf = (texts: Array<{ key: string; en: string; es: string }>): string => createHash('sha256').update(JSON.stringify(texts.map((t) => [t.key, t.en, t.es]).sort((a, b) => (a[0]! < b[0]! ? -1 : 1)))).digest('hex').slice(0, 16);
const PRINTS = Object.fromEntries(PART_KEYS.map((p) => [p, fingerprintOf(textsOf(p))])) as Record<Part, string>;
export const printOf = (part: Part): string => PRINTS[part];
export const isCritical = (t: Text): boolean => Boolean(t.critical || (PARTS[t.part] as { critical?: boolean }).critical);

registerDdl(`create table if not exists wording_review (id uuid primary key default gen_random_uuid(), part text not null, fingerprint text not null, words jsonb not null, reviewer text not null, qualification text not null, reviewed_on date not null,
    recorded_by text not null, recorded_by_name text not null, recorded_at timestamptz not null, ended_at timestamptz)`,
  `create unique index if not exists wording_review_now on wording_review (part) where ended_at is null`,
  `alter table wording_review add column if not exists approved_by text`, `alter table wording_review add column if not exists approved_by_name text`, `alter table wording_review add column if not exists approved_at timestamptz`,
  `create table if not exists wording_correction (id uuid primary key default gen_random_uuid(), text_key text not null, part text not null, en text not null, was text not null, es text not null, note text, translator text not null, recorded_by_name text not null, recorded_at timestamptz not null, withdrawn_at timestamptz)`,
  `create unique index if not exists wording_correction_now on wording_correction (text_key) where withdrawn_at is null`);

interface Review { part: Part; fingerprint: string; reviewer: string; qualification: string; reviewed_on: string; recorded_by_name: string; approved_by_name: string | null; approved_at: Date | null; words: Array<{ key: string; en: string; es: string }> }
const current = async (part?: Part) => query<Review>(`select part, fingerprint, reviewer, qualification, reviewed_on::text as reviewed_on, recorded_by_name, approved_by_name, approved_at, words from wording_review where ended_at is null and ($1::text is null or part = $1)`, [part ?? null]);
export interface Correction { id: string; key: string; part: Part; en: string; was: string; es: string; note: string | null; translator: string; recorded_by_name: string; recorded_at: Date }
/** Corrections that the words in the code do not have yet. */
async function openCorrections(part?: Part): Promise<Correction[]> {
  const rows = await query<Correction>(`select id, text_key as key, part, en, was, es, note, translator, recorded_by_name, recorded_at from wording_correction where withdrawn_at is null and ($1::text is null or part = $1) order by recorded_at`, [part ?? null]);
  const by = new Map(TEXTS.map((t) => [t.key, t])); return rows.filter((r) => { const t = by.get(r.key); return t && t.es !== r.es && t.en === r.en; });
}
export type Standing = 'not_reviewed' | 'changed' | 'reviewed' | 'approved';
const standing = (part: Part, r: Review | undefined): Standing => (!r ? 'not_reviewed' : r.fingerprint !== PRINTS[part] ? 'changed' : r.approved_at ? 'approved' : 'reviewed');

export async function listParts() {
  const [reviews, corrections] = [await current(), await openCorrections()];
  return PART_KEYS.map((key) => { const texts = textsOf(key); const { words: _w, ...r } = reviews.find((x) => x.part === key) ?? ({} as Review); const review = reviews.find((x) => x.part === key);
    return { key, ...PARTS[key], critical: 'critical' in PARTS[key], texts: texts.length, critical_texts: texts.filter(isCritical).length, corrections: corrections.filter((c) => c.part === key).length, state: standing(key, review), review: review ? r : null }; });
}
export async function showPart(part: Part) {
  const [review] = await current(part); const before = new Map((review?.words ?? []).map((w) => [w.key, w])); const corrections = await openCorrections(part);
  return { ...(await listParts()).find((p) => p.key === part)!, fingerprint: PRINTS[part], rows: textsOf(part).map((t) => { const b = before.get(t.key); const c = corrections.find((x) => x.key === t.key);
    return { key: t.key, en: t.en, es: t.es, critical: isCritical(t), changed: Boolean(review) && (!b || b.en !== t.en || b.es !== t.es), glossary: glossaryProblems(t.en, c?.es ?? t.es), correction: c ? { id: c.id, es: c.es, note: c.note, translator: c.translator, by: c.recorded_by_name, at: c.recorded_at } : null }; }) };
}

const waiting = async (part: Part) => { const n = (await openCorrections(part)).length; if (n) throw badRequest(`${n === 1 ? '1 correction is' : `${n} corrections are`} not in the product yet. They come with the next version.`); };
/** A named reader read all texts of a part, exactly as they stand now. */
export async function recordReview(by: { id: string; name: string }, r: { part: Part; fingerprint: string; reviewer: string; qualification: string; reviewed_on: string }): Promise<void> {
  if (r.fingerprint !== PRINTS[r.part]) throw badRequest('These texts changed since the page was opened. Load the page again and review the changed texts.');
  await waiting(r.part);
  await transaction(async (q) => {
    await q(`update wording_review set ended_at = $2 where part = $1 and ended_at is null`, [r.part, now()]);
    await q(`insert into wording_review (part, fingerprint, words, reviewer, qualification, reviewed_on, recorded_by, recorded_by_name, recorded_at) values ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9)`,
      [r.part, r.fingerprint, JSON.stringify(textsOf(r.part).map(({ key, en, es }) => ({ key, en, es }))), r.reviewer, r.qualification, r.reviewed_on, by.id, by.name, now()]);
  });
  await refreshSpanish();
}
/** Only what a named person reviewed can be approved, and only while nothing changed since. */
export async function approvePart(by: { id: string; name: string }, part: Part): Promise<Review> {
  const [review] = await current(part); if (!review) throw badRequest('Record the review by a qualified person first.');
  if (review.fingerprint !== PRINTS[part]) throw badRequest('Texts changed since the review. Have the changed texts reviewed first.');
  if (review.reviewer.trim().toLowerCase() === by.name.trim().toLowerCase()) throw badRequest('Somebody other than the reviewer approves the texts.');
  await waiting(part);
  await query(`update wording_review set approved_by = $2, approved_by_name = $3, approved_at = $4 where part = $1 and ended_at is null`, [part, by.id, by.name, now()]); await refreshSpanish(); return review;
}
export async function takeBackApproval(part: Part): Promise<void> { await query(`update wording_review set approved_by = null, approved_by_name = null, approved_at = null where part = $1 and ended_at is null`, [part]); await refreshSpanish(); }

/** Better Spanish for some texts, from a translator. A critical text never takes a machine's words without a qualified person's own review. */
export async function saveCorrections(by: { name: string }, input: { translator: string; how: 'person' | 'machine'; rows: Array<{ key: string; es: string; note?: string | null }> }): Promise<{ saved: number; same: number }> {
  const texts = new Map(TEXTS.map((t) => [t.key, t])); const take: Array<{ t: Text; es: string; note: string | null }> = []; let same = 0;
  for (const r of input.rows) {
    const t = texts.get(r.key); if (!t) throw badRequest(`The text ${r.key} does not exist. Use the file downloaded from this version.`); const es = r.es.trim(); if (!es || es === t.es) { same += 1; continue; }
    const gaps = (s: string) => (s.match(/\{\{[^}]*\}\}|\{[^}]*\}/g) ?? []).sort().join(' '); if (gaps(t.en) !== gaps(es) && gaps(t.es) !== gaps(es)) throw badRequest(`Keep the parts in braces as they are: “${es.slice(0, 80)}”.`);
    const wrong = glossaryProblems(t.en, es); if (wrong.length) throw badRequest(`Use the glossary’s term (${wrong.join('; ')}): “${es.slice(0, 80)}”.`); take.push({ t, es, note: r.note?.trim() || null });
  }
  if (input.how === 'machine' && take.some(({ t }) => isCritical(t))) throw badRequest('Critical text is never machine-translated without qualified human review.');
  await transaction(async (q) => { for (const { t, es, note } of take) {
    await q(`update wording_correction set withdrawn_at = $2 where text_key = $1 and withdrawn_at is null`, [t.key, now()]);
    await q(`insert into wording_correction (text_key, part, en, was, es, note, translator, recorded_by_name, recorded_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [t.key, t.part, t.en, t.es, es, note, input.translator, by.name, now()]);
  } });
  return { saved: take.length, same };
}
export const withdrawCorrection = (id: string) => query(`update wording_correction set withdrawn_at = $2 where id = $1 and withdrawn_at is null`, [id, now()]);
/** Every open correction with the file it belongs to, for the next version. */
export const correctionsForCode = async () => { const files = new Map(TEXTS.map((t) => [t.key, t.file])); return (await openCorrections()).map((c) => ({ ...c, file: files.get(c.key)! })); };

// ---- What members see ----
let approved = new Set<Part>(); let real = new Set<string>(); let at = 0; let asking: Promise<void> | null = null;
export async function refreshSpanish(): Promise<void> {
  await across('controls', async () => {
    const parts = await query<{ part: Part; fingerprint: string }>(`select part, fingerprint from wording_review where ended_at is null and approved_at is not null`);
    const agencies = await query<{ id: string }>(`select id from agency where settings->'platform'->>'kind' = 'production' and coalesce(settings->'platform'->>'baaReference', '') <> ''`);
    approved = new Set(parts.filter((p) => PRINTS[p.part] === p.fingerprint).map((p) => p.part)); real = new Set(agencies.map((a) => a.id)); at = Date.now();
  });
}
/** Asked again after a minute: another server may have recorded an approval. */
export const freshSpanish = (): Promise<void> => (Date.now() - at < 60_000 ? Promise.resolve() : (asking ??= refreshSpanish().finally(() => { asking = null; })));
/** Whether this part may be shown in Spanish at this agency: always where the records are made up, else once it is approved. A page of no agency (the sign-in) follows the strict rule as soon as one agency is real. */
export const spanishIn = (part: Part, agencyId: string | null | undefined = scopeNow()?.agency): boolean => (agencyId ? !real.has(agencyId) : !real.size) || approved.has(part);
/** What the answer tells a page of members: every part, or the approved ones. */
export const spanishHeader = (agencyId: string | null | undefined): string => ((agencyId ? !real.has(agencyId) : !real.size) ? 'any' : [...approved].join(' ') || 'none');
/** The parts without approved Spanish, for going live. */
export const missingSpanish = async (): Promise<string[]> => { await refreshSpanish(); return PART_KEYS.filter((p) => !approved.has(p)).map((p) => PARTS[p].name); };
