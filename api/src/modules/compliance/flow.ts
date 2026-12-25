// Every compliance register works the same way: the server says which steps are open on a record, what each step asks
// for and who may take it; a step writes the record, its own line in the step history, and the next person's task.
import { now, isAhead } from '../../lib/clock.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { FieldDef, RecordRow } from '../../platform/types.js';
import { closeTask, createTask, notify, sysUpdate, said, type Said } from '../clinical/common.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { textToPdf } from '../documents/pdf.js';
import { agencyToday } from '../../lib/agency-date.js';
import { settingsFor } from './settings.js';
import type { ComplianceSettings } from './rules.js';
import { letterheadOf } from '../setup/brand.js';

export type Register = 'grievance' | 'incident_report' | 'privacy_incident' | 'records_request' | 'corrective_action' | 'corrective_plan' | 'chart_audit' | 'legal_hold' | 'retention_rule';
export interface Ask extends FieldDef { initial?: unknown; /** Several choices shown as a list of ticks, never ticked beforehand. */ ticks?: boolean; rows?: number; /** The values of the list that fit this step. */ choices?: string[]; /** Choices worked out for this item, instead of a list of the agency. */ options?: Array<{ value: string; label: string }>; /** The text to start from, by the answer given to another question. */ drafts?: { by: string; text: Record<string, string> }; /** The answer is a file, uploaded to the item. */ file?: boolean; /** One of the two answers is required: the other one's key. */ either?: string }
/** One step of an item worked through fixed steps. `S` is the settings of the module that owns it (foster care uses the same flow). */
export interface Step<S = ComplianceSettings> {
  key: string; label: string; primary?: boolean | ((r: RecordRow) => boolean); danger?: boolean;
  /** What the step asks for. */
  asks?: (r: RecordRow, ctx: Ctx, s: S) => Ask[] | Promise<Ask[]>;
  /** What the person reads before answering, such as the agency’s own guidance. */
  intro?: (r: RecordRow, ctx: Ctx, s: S) => string | null | Promise<string | null>;
  /** Shown under the title when the step cannot be undone or reaches someone outside. */
  warning?: string;
  open: (r: RecordRow, ctx: Ctx, s: S) => boolean | Promise<boolean>;
  run: (ctx: Ctx, r: RecordRow, v: Record<string, unknown>, s: S) => Promise<{ patch?: Record<string, unknown>; note?: string | null; go?: string } | void>;
}

export const manages = (ctx: Ctx) => ctx.can('compliance.manage');
export const PATHS: Record<string, string> = { grievance: '/compliance/grievances', incident_report: '/compliance/incidents', privacy_incident: '/compliance/privacy', records_request: '/compliance/records', corrective_action: '/o/corrective_action', corrective_plan: '/compliance/plans', chart_audit: '/compliance/audits', compliance_duty: '/o/compliance_duty', legal_hold: '/compliance/holds', retention_rule: '/compliance/retention' };
export const pathOf = (object: string, id: string) => `${PATHS[object] ?? '/compliance'}/${id}`;

/** A task for a compliance item. The sentence says what to do, the item's number stands inside, and it names nobody and stays off the member's record. */
export const giveTask = async (ctx: Ctx, object: string, r: Pick<RecordRow, 'id'> & { number?: unknown }, step: string, words: Said, assignee: string | null | undefined, due: string | null, priority = 'normal') => {
  if (!assignee) return;
  await createTask(ctx, { ...said(words), lines: r.number ? [[getObject(object)?.label ?? 'Number', String(r.number)]] : undefined, assignee_id: assignee, due_date: due, source: 'Compliance', source_key: `${object}:${r.id}:${step}`, priority });
};
export const endTask = (ctx: Ctx, object: string, id: string, step: string) => closeTask(ctx, `${object}:${id}:${step}`);
export async function endAllTasks(ctx: Ctx, object: string, id: string): Promise<void> {
  const rows = await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, `${object}:${id}:`]);
  for (const row of rows) await closeTask(ctx, row.source_key);
}
export const tell = (ctx: Ctx, userId: string | null | undefined, object: string, id: string) => notify(ctx, userId, 'A compliance item needs your attention', 'Open it to see what is needed.', pathOf(object, id));

const day = /^\d{4}-\d{2}-\d{2}$/;
/** Checks what a person typed in a step against what the step asks for. */
export async function readAnswers(ctx: Ctx, asks: Ask[], raw: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const f of asks) {
    if (f.visibleWhen && !f.visibleWhen.in.includes(raw[f.visibleWhen.field] as never)) { out[f.key] = null; continue; }
    let v = raw[f.key];
    if (typeof v === 'string') v = v.trim();
    if (v === undefined || v === '' || v === null || (Array.isArray(v) && !v.length)) {
      if (f.required || (f.either && (raw[f.either] === undefined || raw[f.either] === null || String(raw[f.either]).trim() === ''))) throw badRequest(f.either && !asks.some((x) => (x.key === f.either || x.key === f.key) && x.file) ? `${asks.filter((x) => x.key === f.either || x.key === f.key).map((x, i) => (i ? x.label.toLowerCase() : x.label)).join(' or ')} is required.` : f.either ? `Proof is required: ${asks.filter((x) => x.key === f.either || x.key === f.key).map((x) => x.label.toLowerCase()).join('; or ')}.` : `${f.label} is required.`);
      out[f.key] = null; continue;
    }
    if (f.type === 'boolean') { if (f.required && v !== true) throw badRequest(`${f.label} is required.`); v = v === true; }
    if (f.type === 'date') { if (typeof v !== 'string' || !day.test(v) || Number.isNaN(Date.parse(v))) throw badRequest(`${f.label}: enter a valid date.`); if (f.max === 0 && v > agencyToday(ctx)) throw badRequest(`${f.label} cannot be in the future.`); }
    if (f.type === 'datetime') { const d = new Date(String(v)); if (Number.isNaN(d.getTime())) throw badRequest(`${f.label}: enter a valid date and time.`); if (f.max === 0 && isAhead(d)) throw badRequest(`${f.label} cannot be in the future.`); v = d.toISOString(); }
    if (f.type === 'number' || f.type === 'currency') { v = Number(v); if (!Number.isFinite(v as number) || (v as number) < (f.min ?? 0)) throw badRequest(`${f.label}: enter a number of ${f.min ?? 0} or more.`); }
    if (f.type === 'picklist' && !f.options && !(await picklistOptions(ctx.agency.id, f.picklist!)).some((o) => o.value === v)) throw badRequest(`${f.label}: choose one of the options.`);
    if (f.options && (Array.isArray(v) ? v : [v]).some((x) => !f.options!.some((o) => o.value === String(x)))) throw badRequest(`${f.label}: choose one of the options.`);
    if (f.file && !(await query(`select 1 from o_document where agency_id = $1 and id::text = $2 and deleted_at is null`, [ctx.agency.id, String(v)])).length) throw badRequest(`${f.label}: the file was not found. Upload it again.`);
    if (f.type === 'json' && f.listOf) {
      const list = [...new Set((Array.isArray(v) ? v : [v]).map(String))];
      const known = await query(f.listOf === 'user' ? `select user_id from membership where agency_id = $1 and user_id = any($2::text[])` : `select id from o_${f.listOf} where agency_id = $1 and id::text = any($2::text[]) and deleted_at is null`, [ctx.agency.id, list]);
      if (known.length !== list.length) throw badRequest(`${f.label}: one of the records no longer exists.`); v = list;
    }
    if (f.type === 'lookup' && !(await query(`select 1 from o_${f.ref} where agency_id = $1 and id::text = $2 and deleted_at is null`, [ctx.agency.id, String(v)])).length) throw badRequest(`${f.label}: that record no longer exists.`);
    if (f.choices && !f.choices.includes(String(v))) throw badRequest(`${f.label}: choose one of the options.`);
    if (f.type === 'user' && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, v])).length) throw badRequest(`${f.label}: choose a staff member.`);
    if (['text', 'textarea'].includes(f.type) && String(v).length > (f.maxLength ?? 20_000)) throw badRequest(`${f.label} is too long.`);
    out[f.key] = v;
  }
  return out;
}

export interface StepLine { at: string; by: string; by_name: string; step: string; label: string; note?: string | null }
/** What a register works out again after each of its steps, before the page is shown. */
export const afterStep = new Map<Register, (ctx: Ctx, id: string) => Promise<void>>();
export async function runStep(ctx: Ctx, object: Register, steps: Step[], id: string, key: string, raw: Record<string, unknown>): Promise<{ record: RecordRow; go?: string }> {
  const done = await takeStep(ctx, object, steps, id, key, raw, await settingsFor(ctx.agency.id)); const after = afterStep.get(object); if (!after) return done;
  await after(ctx, id); return { ...done, record: await getRecord(ctx, object, id, { system: true }) };
}
export async function takeStep<S>(ctx: Ctx, object: string, steps: Step<S>[], id: string, key: string, raw: Record<string, unknown>, s: S): Promise<{ record: RecordRow; go?: string }> {
  const r = await getRecord(ctx, object, id);
  const step = steps.find((x) => x.key === key);
  if (!step) throw badRequest('This step does not exist.');
  if (r.subject_user_id && r.subject_user_id === ctx.user.id) throw forbidden('You cannot work on an item about yourself.');
  if (!(await step.open(r, ctx, s))) throw conflict('This step is not open. Reload to see where the item is now.');
  const v = await readAnswers(ctx, step.asks ? await step.asks(r, ctx, s) : [], raw);
  const result = (await step.run(ctx, r, v, s)) ?? {};
  const line: StepLine = { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, step: key, label: step.label, note: result.note ?? null };
  const [fresh] = await query<{ steps: StepLine[] | null }>(`select steps from o_${object} where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  const record = await sysUpdate(ctx, object, id, { ...(result.patch ?? {}), steps: [...(fresh?.steps ?? []), line] }, step.label);
  return { record, go: result.go };
}

export const openSteps = async (ctx: Ctx, steps: Step[], r: RecordRow) => listSteps(ctx, steps, r, await settingsFor(ctx.agency.id));
export async function listSteps<S>(ctx: Ctx, steps: Step<S>[], r: RecordRow, s: S) {
  if (r.subject_user_id && r.subject_user_id === ctx.user.id) return [];
  const out = [];
  for (const x of steps) if (await x.open(r, ctx, s)) out.push({ key: x.key, label: x.label, primary: typeof x.primary === 'function' ? x.primary(r) : x.primary === true, danger: x.danger === true, warning: x.warning ?? null, intro: x.intro ? await x.intro(r, ctx, s) : null, asks: x.asks ? await x.asks(r, ctx, s) : [] });
  return out;
}

/** A letter a named person wrote or approved, filed with the item and never on the member's chart. */
export async function fileLetter(ctx: Ctx, object: string, r: RecordRow, title: string, body: string): Promise<string> {
  if (/\[[^\]]+\]/.test(body)) throw badRequest('Replace the text in square brackets in the letter.');
  const pdf = await textToPdf({ title, body: `# ${title}\n\n${body}\n\n${ctx.user.name}\n${ctx.membership.title ?? ''}\n${ctx.agency.name}`, agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency, { paper: 'letter', memberId: r.member_id as string | null }), footer: String(r.number ?? '') });
  const doc = await createDocumentFromBuffer(ctx, pdf, { name: `${title} ${String(r.number ?? '')} ${agencyToday(ctx)}.pdf`, mime: 'application/pdf', kind: 'generated', source: 'template', documentDate: agencyToday(ctx), links: [{ object, recordId: r.id }], text: body });
  return doc.id;
}

export const logRead = (ctx: Ctx, object: string, r: RecordRow, summary: string, reason?: string) =>
  audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object, recordId: r.id, recordLabel: String(r.number ?? ''), summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
/** Corrective actions still open on an item. */
export const openActions = async (ctx: Ctx, field: string, id: string) => (await query<{ n: number }>(`select count(*)::int as n from o_corrective_action where agency_id = $1 and "${field}" = $2 and deleted_at is null and status in ('open','done')`, [ctx.agency.id, id]))[0]!.n;
export const personName = async (id: unknown): Promise<string> => (id ? (await query<{ name: string }>(`select name from "user" where id = $1`, [id]))[0]?.name ?? '' : '');
