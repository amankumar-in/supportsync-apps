// The guidance library: state policy, health plan documents and law, each pinned to its edition and page, so that a rule can be
// looked up and an answer can name where it stands (TELE-142 to 157). SupportSync keeps the shared sources in the console; an
// agency's own policies in effect are searched beside them and never replace them. No member information belongs here.
// Precedent: the UpToDate and Epic Galaxy way of citing a source with its edition beside every statement.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { agencyToday, dayIn, DEFAULT_ZONE } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists guidance_source (id uuid primary key default gen_random_uuid(), key text not null, title text not null, issuer text not null, label text not null, number text, edition text not null, language text not null default 'English', plan text, programs text[] not null default '{}', url text, checked_on date, check_due date, restricted boolean not null default false, status text not null default 'staged', sha256 text not null, pages int not null, notes text, created_by text not null, created_at timestamptz not null, approved_by text, approved_at timestamptz, retired_at timestamptz)`,
  `alter table guidance_source add column if not exists starts_on date`,
  `alter table guidance_source add column if not exists roles text[] not null default '{}'`,
  `alter table guidance_source add column if not exists landing_page text, add column if not exists method text, add column if not exists size bigint, add column if not exists boxes int, add column if not exists link_only boolean not null default false`,
  `create unique index if not exists guidance_source_one_active on guidance_source (key) where status = 'active'`,
  `create unique index if not exists guidance_source_file on guidance_source (key, sha256) where status <> 'retired'`,
  `create table if not exists guidance_passage (id bigserial primary key, source_id uuid not null references guidance_source(id) on delete cascade, page int not null, seq int not null, content text not null, tsv tsvector not null)`,
  `create index if not exists guidance_passage_tsv on guidance_passage using gin (tsv)`,
  `create index if not exists guidance_passage_page on guidance_passage (source_id, page, seq)`,
);

/** What kind of rule a source is. The label is shown with every citation. */
export const LABELS = { law: 'Law', state: 'State policy', plan: 'Health plan', reference: 'Reference' } as const;
export type Label = keyof typeof LABELS;
export interface Source { id: string; key: string; title: string; issuer: string; label: Label; number: string | null; edition: string; language: string; plan: string | null; programs: string[]; /** Who it is meant for; empty means all staff (TELE-142). */ roles: string[]; url: string | null; checked_on: string | null; check_due: string | null; restricted: boolean; status: 'staged' | 'active' | 'retired'; sha256: string; pages: number; /** The publisher's page that leads to the file. */ landing_page: string | null; /** How the file was fetched. */ method: string | null; size: number | null; /** Boxes to fill in, for a form. */ boxes: number | null; /** A law: only its address is kept, never a copy. */ link_only: boolean; notes: string | null; created_at: Date; approved_by: string | null; approved_at: Date | null; starts_on: string | null }
const SHOWN = `s.id, s.key, s.title, s.issuer, s.label, s.number, s.edition, s.language, s.plan, s.programs, s.roles, s.url, s.checked_on::text, s.check_due::text, s.restricted, s.status, s.pages, s.landing_page, s.method, s.size::int as size, s.boxes, s.link_only, s.notes, s.sha256, s.created_at, s.approved_by, s.approved_at, s.starts_on::text`;

/** Splits a page into passages of a few paragraphs, so that a hit points at the right part of it. */
export function passagesOf(page: string, size = 1500): string[] {
  const out: string[] = []; let now = '';
  for (const block of page.replace(/\r/g, '').split(/\n{2,}|(?<=[.;:])\n/).map((b) => b.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    for (const part of block.length > size ? block.match(new RegExp(`[\\s\\S]{1,${size}}(?:\\s|$)`, 'g')) ?? [block] : [block]) { if (now && now.length + part.length > size) { out.push(now); now = ''; } now = now ? `${now}\n${part.trim()}` : part.trim(); }
  }
  if (now) out.push(now); return out;
}
/** A Medi-Cal number, a Social Security number or a birth date with a name has no place in a rule (TELE-147). */
export const looksPersonal = (text: string): string | null => (/\b\d{3}-\d{2}-\d{4}\b/.test(text) ? 'a Social Security number' : /\b9\d{7}[A-Z]\b/.test(text) ? 'a Medi-Cal number' : null);

export interface NewSource { key: string; title: string; issuer: string; label: Label; number?: string | null; edition: string; language?: string; plan?: string | null; programs?: string[]; url?: string | null; checked_on?: string | null; check_due?: string | null; restricted?: boolean; notes?: string | null; landing_page?: string | null; method?: string | null }
/** A new source or edition waits until an Operator puts it in use. */
export async function stageSource(input: NewSource, file: { sha256: string; pages: string[]; size?: number; boxes?: number }, by: string): Promise<{ id: string; passages: number }> {
  const passages = file.pages.flatMap((p, i) => passagesOf(p).map((content, seq) => ({ page: i + 1, seq, content }))); if (passages.reduce((n, p) => n + p.content.length, 0) < 200) throw badRequest('This file has no text that can be read. A scan cannot be searched.');
  for (const p of passages) { const what = looksPersonal(p.content); if (what) throw badRequest(`Page ${p.page} appears to contain ${what}. Remove it first.`); }
  return transaction(async (q) => {
    const [same] = await q<{ id: string }>(`select id from guidance_source where key = $1 and sha256 = $2 and status <> 'retired'`, [input.key, file.sha256]); if (same) throw conflict('This edition is already in the library.');
    const [s] = await q<{ id: string }>(`insert into guidance_source (key, title, issuer, label, number, edition, language, plan, programs, url, checked_on, check_due, restricted, sha256, pages, notes, created_by, created_at, landing_page, method, size, boxes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) returning id`,
      [input.key, input.title, input.issuer, input.label, input.number ?? null, input.edition, input.language ?? 'English', input.plan ?? null, input.programs ?? [], input.url ?? null, input.checked_on ?? null, input.check_due ?? null, input.restricted ?? false, file.sha256, file.pages.length, input.notes ?? null, by, now(), input.landing_page ?? null, input.method ?? null, file.size ?? null, file.boxes ?? null]);
    await q(`insert into guidance_passage (source_id, page, seq, content, tsv) select $1, x.page, x.seq, x.content, setweight(to_tsvector('english', $2), 'B') || to_tsvector('english', x.content) from jsonb_to_recordset($3::jsonb) as x(page int, seq int, content text)`, [s!.id, `${input.title} ${input.number ?? ''}`, JSON.stringify(passages)]);
    return { id: s!.id, passages: passages.length };
  });
}
/** A law is linked and not copied: its text changes at the publisher, and a copy here would age unseen. It has no passages, so no answer quotes it. */
export async function stageLink(input: NewSource & { url: string }, by: string): Promise<{ id: string; passages: number }> {
  if (input.label !== 'law') throw badRequest('Only a law is kept as a link. Add the document itself.');
  const [same] = await query(`select 1 from guidance_source where key = $1 and status <> 'retired'`, [input.key]); if (same) throw conflict('This law is already in the library.');
  const [s] = await query<{ id: string }>(`insert into guidance_source (key, title, issuer, label, number, edition, language, plan, programs, url, checked_on, check_due, restricted, sha256, pages, notes, created_by, created_at, landing_page, method, link_only) values ($1, $2, $3, 'law', $4, $5, $6, $7, $8, $9, $10, $11, false, $12, 0, $13, $14, $15, $16, 'Link', true) returning id`,
    [input.key, input.title, input.issuer, input.number ?? null, input.edition, input.language ?? 'English', input.plan ?? null, input.programs ?? [], input.url, input.checked_on ?? null, input.check_due ?? null, `link:${input.key}`, input.notes ?? null, by, now(), input.landing_page ?? null]);
  return { id: s!.id, passages: 0 };
}
const ECFR = 'https://www.ecfr.gov/current/'; const CODE = (law: string, section: string) => `https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=${law}&sectionNum=${section}`;
/** The laws that the forms, consents and messages of the product follow, each as the address of its current text. */
const LAWS: Array<[string, string, string, string]> = [
  ['L01', '45 CFR 164.508, HIPAA authorization', 'HHS', `${ECFR}title-45/part-164/section-164.508`], ['L02', '42 CFR Part 2, substance use disorder patient records', 'HHS', `${ECFR}title-42/part-2`], ['L03', 'Civil Code 56.11, authorization to release medical information', 'California', CODE('CIV', '56.11')],
  ['L04', 'Family Code 6924, minor consent to mental health treatment', 'California', CODE('FAM', '6924')], ['L05', 'Health and Safety Code 123115, limits on a parent’s access', 'California', CODE('HSC', '123115')], ['L06', '45 CFR Part 162, HIPAA transaction standards', 'HHS', `${ECFR}title-45/part-162`],
  ['L07', 'Civil Code 56.101, handling of medical information', 'California', CODE('CIV', '56.101')], ['L08', '47 CFR 64.1200, calls and texts (TCPA)', 'FCC', `${ECFR}title-47/part-64/section-64.1200`], ['L09', '45 CFR Part 92, Section 1557', 'HHS', `${ECFR}title-45/part-92`],
];
/** Puts them on the list once. An Operator puts each in use, as every source. */
export async function ensureLaws(): Promise<void> { for (const [key, title, issuer, url] of LAWS) if (!(await query(`select 1 from guidance_source where key = $1 limit 1`, [key])).length) await stageLink({ key, title, issuer, label: 'law', edition: 'Current text', url }, 'SupportSync'); }
/** Puts an edition in use, now or from a stated day forward, never backward (CONS-238). The one before it stays on file and is
 *  no longer searched (TELE-144). */
export async function activateSource(id: string, by: string, from?: string | null): Promise<Source> {
  const today = dayIn(DEFAULT_ZONE); if (from && from < today) throw badRequest('An edition starts today or later, never in the past.');
  return transaction(async (q) => {
    const [s] = await q<Source>(`select ${SHOWN} from guidance_source s where s.id = $1 for update`, [id]); if (!s) throw notFound('Source'); if (s.status === 'active') throw conflict('This edition is already in use.');
    // A change to what is in use takes two people: whoever added the new edition cannot be the one who puts it in place of the old (CONS-236).
    const [old] = await q<{ added: string }>(`select n.created_by as added from guidance_source n where n.id = $1 and exists (select 1 from guidance_source a where a.key = n.key and a.status = 'active')`, [id]);
    if (old && old.added === by) throw conflict('You added this edition. Another Operator puts it in place of the one in use.');
    if (from && from > today) {
      const [later] = await q<Source>(`update guidance_source s set approved_by = $2, approved_at = $3, starts_on = $4, status = 'staged', retired_at = null where s.id = $1 returning ${SHOWN}`, [id, by, now(), from]); return later!;
    }
    await q(`update guidance_source set status = 'retired', retired_at = $2 where key = $1 and status = 'active'`, [s.key, now()]); const [done] = await q<Source>(`update guidance_source s set status = 'active', approved_by = $2, approved_at = $3, retired_at = null, starts_on = null where s.id = $1 returning ${SHOWN}`, [id, by, now()]); return done!;
  });
}
/** An approval that has not taken effect can be taken back. */
export async function cancelStart(id: string): Promise<void> { const r = await query(`update guidance_source set approved_by = null, approved_at = null, starts_on = null where id = $1 and status = 'staged' and starts_on is not null returning id`, [id]); if (!r.length) throw conflict('This edition has no start date to take back.'); }
/** Editions whose start day has come take over. Asked before the library is read, so no job can be late. */
async function startDue(): Promise<void> {
  const due = await query<{ id: string; key: string }>(`select id, key from guidance_source where status = 'staged' and starts_on <= $1 order by starts_on`, [dayIn(DEFAULT_ZONE)]); if (!due.length) return;
  await transaction(async (q) => { for (const s of due) { await q(`update guidance_source set status = 'retired', retired_at = $2 where key = $1 and status = 'active'`, [s.key, now()]); await q(`update guidance_source set status = 'active', starts_on = null where id = $1 and status = 'staged'`, [s.id]); } });
}
export async function retireSource(id: string): Promise<void> { const r = await query(`update guidance_source set status = 'retired', retired_at = $2 where id = $1 and status <> 'retired' returning id`, [id, now()]); if (!r.length) throw notFound('Source'); }
export async function markChecked(id: string, on: string, due: string | null): Promise<void> { const r = await query(`update guidance_source set checked_on = $2, check_due = $3 where id = $1 and status <> 'retired' returning id`, [id, on, due]); if (!r.length) throw notFound('Source'); }
export const allSources = async (): Promise<Source[]> => (await startDue(), query<Source>(`select ${SHOWN} from guidance_source s order by (s.status = 'staged') desc, s.status, s.issuer, s.title`));

// ---------- Search ----------

/** A Social Security number, a client index number or a date of birth written out. */
const PERSONAL = /\b\d{3}-\d{2}-\d{4}\b|\b9\d{7}[A-Z]\b|\b(?:DOB|date of birth)\s*:?\s*\d/i;

/** Words the state or a plan renamed: a question in either word finds both (TELE-155). */
const SAME: Array<[RegExp, string]> = [
  [/presumptive authorization/i, 'streamlined authorization'], [/streamlined authorization/i, 'presumptive authorization'], [/\becm\b/i, 'enhanced care management'], [/enhanced care management/i, 'ecm'], [/\bchw\b/i, 'community health worker'], [/community health worker/i, 'chw'], [/\bpofs?\b/i, 'population of focus'], [/populations? of focus/i, 'pof'],
  [/community supports?/i, 'in lieu of services'], [/lead care manager/i, 'lcm'], [/\bji\b|justice.involved/i, 'justice involved reentry'], [/\bphm\b/i, 'population health management'], [/\bmcp\b/i, 'managed care plan'], [/care plan/i, 'care management plan'],
];
/** Said with the answer when the question uses a name that was changed, or means a term by another one (TELE-155). */
const RENAMED: Array<[RegExp, string]> = [[/presumptive authorization|streamlined authorization/i, 'The September 2026 ECM Policy Guide renamed “presumptive authorization” to “streamlined authorization”. Say so in the answer.']];
export function searchWords(question: string): string { const extra = SAME.filter(([re]) => re.test(question)).map(([, more]) => more); const words = [...new Set(`${question} ${extra.join(' ')}`.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => w.length > 1).slice(0, 40); return words.join(' or '); }
export interface Hit { source_id: string; title: string; issuer: string; label: string; edition: string; page: number | null; text: string; url: string | null; checked_on: string | null; caution: string | null; link: string }
const caution = (s: { label?: Label; check_due: string | null; newer: boolean }, today: string): string | null =>
  [s.label === 'law' ? 'Counsel has not reviewed this.' : null, s.newer ? 'A newer edition is under review.' : s.check_due && s.check_due < today ? 'The check of this source is overdue.' : null].filter(Boolean).join(' ') || null;

export async function searchGuidance(ctx: Ctx, input: { question: string; plan?: string | null; program?: string | null; limit?: number }): Promise<{ hits: Hit[]; plans: string[]; ask_plan?: string; renamed?: string; not_researched?: string }> {
  const words = searchWords(input.question); const limit = input.limit ?? 8; if (!words) return { hits: [], plans: [] }; await startDue();
  const rows = await query<Source & { page: number; content: string; rank: number; newer: boolean }>(
    `select ${SHOWN}, p.page, p.content, ts_rank_cd(p.tsv, w, 33) * (case s.label when 'reference' then 0.8 else 1 end) as rank, exists (select 1 from guidance_source n where n.key = s.key and n.status = 'staged') as newer
       from guidance_passage p join guidance_source s on s.id = p.source_id, websearch_to_tsquery('english', $1) w
      where s.status = 'active' and p.tsv @@ w and (s.plan is null or s.plan = $2) and ($3::text is null or s.programs = '{}' or $3 = any(s.programs)) order by rank desc limit $4`, [words, input.plan ?? null, input.program ?? null, limit * 3]);
  // At most three passages of one document, so that one long guide does not push out the plan's own rule.
  const seen = new Map<string, number>(); const shared = rows.filter((r) => { const n = (seen.get(r.id) ?? 0) + 1; seen.set(r.id, n); return n <= 3; }).slice(0, limit)
    .map((r): Hit => ({ source_id: r.id, title: r.title, issuer: r.issuer, label: LABELS[r.label], edition: r.edition, page: r.page, text: r.restricted ? `${r.content.slice(0, 200)}…` : r.content, url: r.url, checked_on: r.checked_on, caution: caution(r, agencyToday(ctx)), link: `/documents/guidance/${r.id}?page=${r.page}` }));
  const own = ctx.can('policy.view') ? await query<{ id: string; name: string; version: number; effective_on: string | null; content: string | null; summary: string | null; text: string | null }>(
    `select o.id, o.name, o.version, o.effective_on::text, o.summary, ts_headline('english', left(coalesce(t.content, o.summary, ''), 200000), w, 'MaxFragments=3, MinWords=30, MaxWords=90, StartSel="", StopSel="", FragmentDelimiter=" … "') as text
       from o_policy o left join doc_text t on t.document_id = o.document_id, websearch_to_tsquery('english', $2) w
      where o.agency_id = $1 and o.deleted_at is null and o.status = 'active' and to_tsvector('english', left(o.name || ' ' || coalesce(o.summary, '') || ' ' || coalesce(t.content, ''), 300000)) @@ w order by ts_rank_cd(to_tsvector('english', left(o.name || ' ' || coalesce(o.summary, '') || ' ' || coalesce(t.content, ''), 300000)), w, 33) desc limit 3`, [ctx.agency.id, words]) : [];
  // With no plan named, only statewide sources answer, and the person is asked which plan is meant (TELE-159). Two plans are never put into one answer.
  const others = input.plan ? [] : (await query<{ plan: string }>(`select distinct s.plan from guidance_passage p join guidance_source s on s.id = p.source_id, websearch_to_tsquery('english', $1) w where s.status = 'active' and s.plan is not null and p.tsv @@ w order by s.plan`, [words])).map((r) => r.plan);
  const ask = others.length ? { ask_plan: `These health plans have their own documents on this: ${others.join(', ')}. Ask the person which plan they mean, then search again with it.` } : {};
  // A plan with none of its own documents in the library is said to be not yet researched, whatever statewide pages were found (TELE-156, 165).
  const [held] = input.plan ? await query<{ n: number }>(`select count(*)::int as n from guidance_source where status = 'active' and plan = $1`, [input.plan]) : [];
  const gap = held && !held.n ? { not_researched: `The library holds no documents of ${input.plan}. Say “Not yet researched” for this plan, that its work is done by hand, and how. Say nothing about this plan from memory.` } : {};
  const renamed = RENAMED.find(([re]) => re.test(input.question))?.[1];
  // Which edition the ECM rules follow, and that the plan's own page still shows the older one (TELE-154).
  const edition = /cencal/i.test(input.plan ?? '') && (input.program === 'ecm' || /\bECM\b|enhanced care/i.test(input.question)) ? { edition_note: 'ECM rules here follow the September 2026 DHCS ECM Policy Guide. CenCal Health’s own page still links the August 2024 edition.' } : {};
  // An agency policy passage that holds a person's identifier is not used (TELE-157).
  const clean = own.filter((o) => !PERSONAL.test(o.text ?? ''));
  return { hits: [...shared, ...clean.map((o): Hit => ({ source_id: o.id, title: o.name, issuer: ctx.agency.name, label: 'Agency policy', edition: `Version ${o.version}`, page: null, text: o.text ?? '', url: null, checked_on: o.effective_on, caution: null, link: `/o/policy/${o.id}` }))], plans: [...new Set(shared.map((h) => rows.find((r) => r.id === h.source_id)!.plan).filter((p): p is string => Boolean(p)))], ...ask, ...gap, ...edition, ...(renamed ? { renamed } : {}) };
}
export async function sourcePages(id: string, page: number, count: number, today: string): Promise<{ source: Source & { caution: string | null }; pages: Array<{ page: number; text: string }> }> {
  const [s] = await query<Source & { newer: boolean }>(`select ${SHOWN}, exists (select 1 from guidance_source n where n.key = s.key and n.status = 'staged') as newer from guidance_source s where s.id = $1 and s.status <> 'staged'`, [id]); if (!s) throw notFound('Source');
  const rows = await query<{ page: number; text: string }>(`select page, string_agg(content, E'\\n\\n' order by seq) as text from guidance_passage where source_id = $1 and page between $2 and $3 group by page order by page`, [id, page, page + count - 1]);
  return { source: { ...s, caution: caution(s, today) }, pages: s.restricted ? rows.map((r) => ({ page: r.page, text: `${r.text.slice(0, 200)}…` })) : rows };
}

// ---------- Actions ----------

const plan = z.string().max(80).nullable().optional().describe('Only this health plan’s documents, with the statewide ones. The plan’s name as listed, for example CenCal Health.'); const program = z.enum(['ecm', 'cs', 'foster', 'billing', 'behavioral_health', 'privacy']).nullable().optional().describe('Only documents about this program, with the general ones.');
defineAction({
  name: 'search_guidance', title: 'Search rules and guidance', effect: 'read', permission: [], description: 'Finds what law, state policy, a health plan’s documents or the agency’s own policies say. Every rule, deadline, eligibility condition or billing requirement in an answer must come from here. Gives the passage, the document, its edition, the page and the link to cite.',
  input: z.object({ question: z.string().trim().min(3, 'Enter a search term.').max(400).describe('What to look for, in the words of the rule: “ECM comprehensive assessment deadline after authorization”.'), plan, program, limit: z.number().int().min(1).max(20).default(8).describe('How many passages.') }),
  run: async (ctx, i) => { const r = await searchGuidance(ctx, i); return r.hits.length ? r : { ...r, note: 'Nothing in the library matches. Say that the library holds nothing on it. Do not answer from memory.' }; },
});
defineAction({
  name: 'read_guidance_pages', title: 'Read guidance pages', effect: 'read', permission: [], description: 'Whole pages of a document in the guidance library, to read around a passage that search_guidance found.',
  input: z.object({ source_id: z.uuid('Source is required.').describe('The document.'), page: z.number().int().min(1).default(1).describe('First page.'), count: z.number().int().min(1).max(5).default(2).describe('How many pages.') }), run: async (ctx, i) => sourcePages(i.source_id, i.page, i.count, agencyToday(ctx)),
});
defineAction({
  name: 'list_guidance_sources', title: 'List guidance documents', effect: 'read', permission: [], description: 'The documents in the guidance library that are in use, with issuer, edition and when each was last checked.', input: z.object({}),
  run: async (ctx) => ({ sources: (await query<Source & { newer: boolean }>(`select ${SHOWN}, exists (select 1 from guidance_source n where n.key = s.key and n.status = 'staged') as newer from guidance_source s where s.status = 'active' order by s.label, s.issuer, s.title`)).map((s) => ({ ...s, label_name: LABELS[s.label], caution: caution(s, agencyToday(ctx)) })) }),
});
