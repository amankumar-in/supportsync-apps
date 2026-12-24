// The library of health plans' and state forms, one for all agencies: each published edition by its fingerprint, the boxes read from it, and the map that says what each box
// is filled from. The forms shipped with the product (planforms/maps) stand in it as editions like any other. Agencies use only what is active here.
// Holds no agency's and no member's data. Precedents: DocuSign's template versions, REDCap's data dictionary; research plan-form registry and staging.
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { planById } from '../../platform-console/registry.js';
import { builtInSets, namesFromBefore, setLibrary, type Control, type FormDef, type FormSet } from '../maps.js';
import type { Box } from './inventory.js';
import { boxKey, labelOf } from './inventory.js';
import type { Proposal } from './matcher.js';

registerDdl(
  // One row is one edition of one form. Its file and its fingerprint never change.
  `create table if not exists pf_template (
     id uuid primary key default gen_random_uuid(), set_key text not null, form_key text not null, plan_id text, program text not null, kind text not null, title text not null, number text, edition text, language text not null default 'English',
     url text, landing_page text, channel text, needs_auth boolean not null default false, age_min int, age_max int, signed boolean not null default false, requirement text, requirement_source text, flatten boolean not null default false,
     sha256 text not null, bytes bytea, size int, pages int not null, boxes jsonb not null default '[]', page_text jsonb, status text not null default 'staged', built_in boolean not null default false, provenance text, retrieved_on date, added_by text, added_by_name text, added_at timestamptz not null,
     active_at timestamptz, active_by_name text, retired_at timestamptz, retired_reason text, replaces uuid, watch text not null default 'person', visit_days int not null default 90, visited_on date, visited_by_name text, linked boolean)`,
  `alter table pf_template add column if not exists for_referrer text, add column if not exists for_counties jsonb, add column if not exists for_service text, add column if not exists for_product text`,
  `create unique index if not exists pf_template_one_active on pf_template (set_key, form_key) where status = 'active'`,
  `create unique index if not exists pf_template_file on pf_template (set_key, form_key, sha256)`,
  // One row is one version of the map of an edition. Once it is active it never changes: a correction is the next version.
  `create table if not exists pf_map (
     id uuid primary key default gen_random_uuid(), template_id uuid not null references pf_template(id), version int not null, status text not null default 'draft', decisions jsonb not null default '{}', proposals jsonb not null default '{}',
     started_at timestamptz not null, started_by_name text, submitted_at timestamptz, submitted_by text, submitted_by_name text, approved_at timestamptz, approved_by text, approved_by_name text, returned_note text, checks jsonb, note text, unique (template_id, version))`,
  `create unique index if not exists pf_map_one_active on pf_map (template_id) where status = 'active'`,
  // Wording people confirmed on each plan's forms: a printed label and the element it asks for, never a value.
  `create table if not exists pf_memory (plan_id text not null, element text not null, label text not null, added_at timestamptz not null, primary key (plan_id, element, label))`,
  // What was looked at, found and decided. Only grows.
  `create table if not exists pf_log (id bigserial primary key, template_id uuid, at timestamptz not null, by_name text, kind text not null, summary text not null, detail jsonb)`,
  `create index if not exists pf_log_template_idx on pf_log (template_id, id desc)`,
);

export type Use = 'record' | 'attested' | 'staff' | 'never' | 'plan';
/** record: from a verified record. attested: ticked by a reviewer under their name. staff: typed on this form. never: a signature. plan: the plan's own box, left empty. */
export interface Decision { use: Use; field?: string; value?: string; transform?: string; attests?: string; element?: string; how: 'accepted' | 'changed' | 'carried' | 'built_in'; by: string; at: string }
export interface Template {
  id: string; set_key: string; form_key: string; plan_id: string | null; program: string; kind: FormDef['kind']; title: string; number: string | null; edition: string | null; language: string; url: string | null; landing_page: string | null; channel: string | null; needs_auth: boolean; age_min: number | null; age_max: number | null; signed: boolean;
  /** Whom the edition is for, when the plan has more than one. */ for_referrer: 'contracted' | 'other' | null; for_counties: string[] | null; for_service: string | null; for_product: string | null;
  requirement: string | null; requirement_source: string | null; flatten: boolean; sha256: string; size: number | null; pages: number; boxes: Box[]; status: 'staged' | 'active' | 'retired' | 'rejected'; built_in: boolean; provenance: string | null; retrieved_on: string | null; added_by_name: string | null; added_at: Date; active_at: Date | null; active_by_name: string | null; retired_at: Date | null; retired_reason: string | null; replaces: string | null;
  watch: 'automatic' | 'person'; visit_days: number; visited_on: string | null; visited_by_name: string | null; linked: boolean | null;
}
export interface FormMap { id: string; template_id: string; version: number; status: 'draft' | 'review' | 'active' | 'retired'; decisions: Record<string, Decision>; proposals: Record<string, Proposal>; started_at: Date; started_by_name: string | null; submitted_at: Date | null; submitted_by: string | null; submitted_by_name: string | null; approved_at: Date | null; approved_by_name: string | null; returned_note: string | null; checks: Check[] | null; note: string | null }
export interface Check { name: string; ok: boolean; detail: string | null }
const COLUMNS = `id, set_key, form_key, plan_id, program, kind, title, number, edition, language, url, landing_page, channel, needs_auth, age_min, age_max, signed, requirement, requirement_source, flatten, sha256, size, pages, status, built_in, provenance, to_char(retrieved_on, 'YYYY-MM-DD') as retrieved_on, added_by_name, added_at, active_at, active_by_name, retired_at, retired_reason, replaces, watch, visit_days, to_char(visited_on, 'YYYY-MM-DD') as visited_on, visited_by_name, linked, for_referrer, for_counties, for_service, for_product`;

export const templates = (where = 'true', params: unknown[] = []) => query<Template & { box_count: number }>(`select ${COLUMNS}, '[]'::jsonb as boxes, jsonb_array_length(boxes) as box_count from pf_template where ${where} order by plan_id nulls first, title, added_at desc`, params);
export async function template(id: string): Promise<Template> { const [t] = await query<Template>(`select ${COLUMNS}, boxes from pf_template where id = $1`, [id]); if (!t) throw notFound('Form'); return t; }
export async function templateBytes(sha256: string): Promise<Buffer | null> { const [t] = await query<{ bytes: Buffer }>(`select bytes from pf_template where sha256 = $1 and bytes is not null limit 1`, [sha256]); return t?.bytes ?? null; }
export const mapsOf = (templateId: string) => query<FormMap>(`select * from pf_map where template_id = $1 order by version desc`, [templateId]);
export async function log(templateId: string | null, by: string | null, kind: string, summary: string, detail?: unknown): Promise<void> { await query(`insert into pf_log (template_id, at, by_name, kind, summary, detail) values ($1,$2,$3,$4,$5,$6)`, [templateId, now(), by, kind, summary, detail === undefined ? null : JSON.stringify(detail)]); }
export const logOf = (ids: string[]) => query<{ id: number; at: Date; by_name: string | null; kind: string; summary: string }>(`select id, at, by_name, kind, summary from pf_log where template_id = any($1::uuid[]) order by id desc limit 200`, [ids]);

/** The map as the fill engine reads it. A box nobody decided is not on it, so such a map cannot be used (library/work.ts checks it). */
export function controlsOf(boxes: Box[], decisions: Record<string, Decision>): Control[] {
  // On a form measured against the state's standard, a box that carries none of its elements is the plan's own addition.
  const measured = Object.values(decisions).some((d) => d.element);
  return boxes.flatMap((b): Control[] => {
    const d = decisions[boxKey(b)]; if (!d) return []; const label = labelOf(b); const base = { page: b.page, name: b.name, x: b.x, y: b.y, w: b.w, h: b.h, label: b.type === 'check' ? b.left || b.above || label : label, ...(b.on ? { on: b.on } : {}), ...(b.type === 'check' && b.right ? { labelRight: b.right } : {}), ...(b.options ? { options: b.options } : {}), ...(b.preset ? { preset: b.preset } : {}) };
    if (b.type === 'signature' || b.type === 'button' || d.use === 'never') return [{ ...base, type: b.type === 'signature' ? 'signature' : b.type === 'check' ? 'check' : 'text', fill: 'never' }];
    if (d.use === 'plan') return [{ ...base, type: b.type === 'check' ? 'check' : 'text', fill: 'never', byHand: 'The plan’s own box. It stays empty.' }];
    return [{ ...base, type: b.type === 'check' ? 'check' : 'text', fill: d.use, ...(d.use === 'record' ? { source: d.value ? `${d.field}=${d.value}` : d.field, transform: d.transform } : {}), ...(d.use === 'attested' ? { attests: d.attests ?? 'population_of_focus' } : {}), ...(measured && d.use === 'staff' && !d.element ? { extra: true as const } : {}) }];
  });
}
export function formOf(t: Template, m: Pick<FormMap, 'id' | 'version' | 'decisions'>): FormDef {
  return { id: t.form_key, title: t.title, number: t.number ?? '', language: t.language, url: t.url ?? '', sha256: t.sha256, pages: t.pages, purpose: '', needsAuth: t.needs_auth, ...(t.age_min !== null || t.age_max !== null ? { age: [t.age_min ?? 0, t.age_max ?? 200] as [number, number] } : {}), ...(t.for_referrer || t.for_counties?.length || t.for_service || t.for_product ? { when: { ...(t.for_referrer ? { referrer: t.for_referrer } : {}), ...(t.for_counties?.length ? { counties: t.for_counties } : {}), ...(t.for_service ? { service: t.for_service } : {}), ...(t.for_product ? { product: t.for_product } : {}) } } : {}), step: '', phase: 0, kind: t.kind, channel: t.channel ?? '', signed: t.signed, controls: namesFromBefore(t.form_key, controlsOf(t.boxes, m.decisions)), program: t.program, mapId: m.id, mapVersion: m.version, flatten: t.flatten, ...(t.requirement ? { requirement: t.requirement as FormDef['requirement'], requirementSource: t.requirement_source ?? undefined } : {}) };
}

// ---------- What agencies use ----------

let loaded = 0; let loading: Promise<void> | null = null;
/** Reads the active forms again, at most every half minute unless asked. Other servers see a change within that time. */
export async function freshLibrary(force = false): Promise<void> {
  if (!force && Date.now() - loaded < 30_000) return; if (loading && !force) return loading;
  loading = (async () => {
    const rows = await query<Template & { map_id: string; version: number; decisions: Record<string, Decision> }>(`select ${COLUMNS.split(', ').map((c) => (c.startsWith('to_char') ? c : c)).join(', ')}, boxes, m.map_id, m.version, m.decisions from pf_template t join (select id as map_id, template_id, version, decisions, status as map_status from pf_map) m on m.template_id = t.id and m.map_status = 'active' where t.status = 'active' and not t.built_in`);
    const sets = new Map<string, FormSet>(); for (const t of rows) { const set = sets.get(t.set_key) ?? { key: t.set_key, plan: t.plan_id ? planById(t.plan_id)?.name ?? t.plan_id : 'State of California', planId: t.plan_id ?? undefined, payerIds: [], program: 'any', retrieved: t.retrieved_on ?? '', accepted: false, acceptanceNote: '', forms: [] }; set.forms.push(formOf(t, { id: t.map_id, version: t.version, decisions: t.decisions })); sets.set(t.set_key, set); }
    setLibrary([...sets.values()], await query<{ set_key: string; form_key: string }>(`select b.set_key, b.form_key from pf_template b where b.built_in and b.status = 'retired'`)); loaded = Date.now();
  })().finally(() => { loading = null; }); return loading;
}
const kept = new Map<string, FormDef>();
/** The form exactly as it was mapped when a draft was started. An active map never changes, so it is read once. */
export async function formByMap(mapId: string): Promise<FormDef> {
  const held = kept.get(mapId); if (held) return held; const [m] = await query<FormMap>(`select * from pf_map where id = $1`, [mapId]); if (!m) throw notFound('Form map'); const def = formOf(await template(m.template_id), m); if (['active', 'retired'].includes(m.status)) kept.set(mapId, def); return def;
}

// ---------- The forms shipped with the product ----------

const REQUIREMENT: Array<[RegExp, NonNullable<FormDef['requirement']>, string]> = [[/^CS-REF$/, 'required', 'CenCal Health Community Supports page and authorization reference guide'], [/^CS-CLOSE$/, 'required', 'Community Supports discontinuation request, page 1: before services end'], [/^REF-/, 'conditional', 'When the agency refers a member'], [/^FORM-B/, 'optional', 'CenCal Health ECM forms outline: encouraged, not required'], [/^FORM-DII/, 'conditional', 'When the goals do not fit on Form D'], [/^FORM-(C|D|H)/, 'required', 'CenCal Health ECM forms outline'], [/^FORM-E/, 'required', 'CenCal Health ECM forms outline, before services end'], [/^ASCMI/, 'conditional', 'When the member shares information under ASCMI']];
export const requirementOf = (id: string) => { const hit = REQUIREMENT.find(([rx]) => rx.test(id)); return hit ? { requirement: hit[1], source: hit[2] } : null; };
/** Puts the shipped forms on the list, once per edition. Their maps were confirmed before release and are tested with the code. */
export async function syncBuiltIn(): Promise<void> {
  for (const set of builtInSets()) for (const form of set.forms) {
    const [there] = await query(`select 1 from pf_template where set_key = $1 and form_key = $2 and sha256 = $3`, [set.key, form.id, form.sha256]); if (there) continue; const [newer] = await query(`select 1 from pf_template where set_key = $1 and form_key = $2 and status = 'active' and not built_in`, [set.key, form.id]);
    const boxes: Box[] = form.controls.map((c) => ({ page: c.page, name: c.name, type: c.type, ...(c.on ? { on: c.on } : {}), x: c.x, y: c.y, w: c.w, h: c.h, left: c.label, right: c.labelRight ?? '', above: '', ...(c.options ? { options: c.options } : {}), ...(c.preset ? { preset: c.preset } : {}) })); const at = now().toISOString(); const by = 'SupportSync'; const req = requirementOf(form.id);
    const decisions = Object.fromEntries(form.controls.map((c): [string, Decision] => { const [field, value] = (c.source ?? '').split('='); return [boxKey(c), { use: c.type === 'signature' ? 'never' : c.fill, ...(c.fill === 'record' ? { field, ...(value ? { value } : {}), transform: c.transform } : {}), ...(c.attests ? { attests: c.attests } : {}), how: 'built_in', by, at }]; }));
    await query(`update pf_template set status = 'retired', retired_at = $3, retired_reason = 'A newer edition was shipped' where set_key = $1 and form_key = $2 and status = 'active' and built_in`, [set.key, form.id, now()]);
    const [t] = await query<{ id: string }>(`insert into pf_template (set_key, form_key, plan_id, program, kind, title, number, edition, language, url, channel, needs_auth, age_min, age_max, signed, requirement, requirement_source, sha256, pages, boxes, status, built_in, provenance, retrieved_on, added_by_name, added_at, active_at, active_by_name, watch)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,true,'Published by the plan or the state; fingerprint checked',$22,$23,$24,$24,$23,$25) returning id`,
      [set.key, form.id, set.planId ?? null, form.program ?? (set.program || 'ecm'), form.kind, form.title, form.number || null, form.number || null, form.language, form.url || null, form.channel, form.needsAuth, form.age?.[0] ?? null, form.age?.[1] ?? null, form.signed === true || form.controls.some((c) => c.type === 'signature'), req?.requirement ?? null, req?.source ?? null, form.sha256, form.pages, JSON.stringify(boxes), newer ? 'retired' : 'active', set.retrieved || null, by, now(), /dhcs\.ca\.gov/.test(form.url) ? 'person' : 'automatic']);
    await query(`insert into pf_map (template_id, version, status, decisions, started_at, started_by_name, approved_at, approved_by_name) values ($1,1,$2,$3,$4,$5,$4,$5)`, [t!.id, newer ? 'retired' : 'active', JSON.stringify(decisions), now(), by]);
  }
}
