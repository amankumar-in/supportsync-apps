// The responses to one form: the table with chosen questions as columns, a summary of each question, export, comments, correction and deletion.
// Precedent: Jotform Tables and REDCap's data exports.
import { scoreRestricted } from '../clinical/forms.js';
import { count } from '../../lib/words.js';
import { saveTagged, tagged } from '../../lib/tagged-pdf.js';
import { assertExport } from '../../platform/record-rights.js';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { deleteRecord, getRecord, listRecords, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { allFields, dayWords, displayValue, evaluateForm, isEmpty, isInput, tr, type Answers, type FormDefinition, type FormField } from '../clinical/forms-eval.js';
import { formContext, sys, todayOf } from '../clinical/common.js';
import { finalAnswers, keepGiven } from '../clinical/forms.js';
import { writeXlsx } from '../exchange/table.js';
import { toCsv } from '../workforce/service.js';
import { checkLookups, hideLookups } from './lookup.js';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { wrap } from './pdf.js';
import { drawLine, simplified } from '../../lib/any-script.js';
import { rulesOf } from './rules.js';

export interface ResultsQuery { from?: string; to?: string; programId?: string; status?: string }
export interface Column { key: string; label: string; type: string; sensitive: boolean }
export interface ResultRow { id: string; number: string; member_id: string; member: string; status: string; put_away: boolean; completed_at: string | null; administered_on: string | null; version: number; total_score: number | null; score_band: string | null; comments: number; values: Record<string, string> }

/** The questions of a form across its published versions, newest wording first. */
async function fieldsOf(ctx: Ctx, formId: string): Promise<Map<string, FormField>> {
  const versions = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null order by version desc`, [ctx.agency.id, formId]);
  const out = new Map<string, FormField>();
  for (const v of versions) for (const f of allFields(v.definition)) if ((isInput(f) || ['calculated', 'hidden', 'unique_id', 'sequence', 'timestamp'].includes(f.type)) && !out.has(f.key)) out.set(f.key, f);
  return out;
}

/** The completed forms this person may see, with their answers. Read through the record engine, so access and restricted rows apply. */
async function rowsOf(ctx: Ctx, formId: string, q: ResultsQuery): Promise<RecordRow[]> {
  assertCan(ctx, 'form_response.view');
  const filters = [{ field: 'form_id', op: 'eq' as const, value: formId }, ...(q.status ? [{ field: 'status', op: 'eq' as const, value: q.status }] : []), ...(q.programId ? [{ field: 'program_id', op: 'eq' as const, value: q.programId }] : [])];
  const out: RecordRow[] = [];
  for (let page = 1; page <= 25; page++) {
    const found = await listRecords(ctx, 'form_response', { filters, page, pageSize: 200, sort: [{ field: 'administered_on', dir: 'desc' }] });
    out.push(...found.records);
    if (found.records.length < 200) break;
  }
  const day = (r: RecordRow) => String(r.administered_on ?? '').slice(0, 10);
  return out.filter((r) => (!q.from || day(r) >= q.from) && (!q.to || day(r) <= q.to));
}
/** Answers by response, with a chosen record the reader may not see shown as restricted. */
async function answersOf(ctx: Ctx, rows: RecordRow[]) {
  const found = await query<{ id: string; answers: Answers | null; definition: FormDefinition }>(`select r.id, r.answers, v.definition from o_form_response r join o_form_version v on v.id = r.form_version_id where r.agency_id = $1 and r.id = any($2::uuid[])`, [ctx.agency.id, rows.map((r) => r.id)]);
  return new Map(await Promise.all(found.map(async (r) => [r.id, await hideLookups(ctx, r.definition, r.answers ?? {})] as const)));
}

export async function formResults(ctx: Ctx, formId: string, q: ResultsQuery = {}): Promise<{ columns: Column[]; rows: ResultRow[]; total: number }> {
  await getRecord(ctx, 'form_definition', formId);
  const fields = await fieldsOf(ctx, formId);
  const rows = await rowsOf(ctx, formId, q);
  const answers = await answersOf(ctx, rows);
  const counts = new Map((await query<{ response_id: string; n: number }>(`select response_id, count(*)::int as n from form_comment where agency_id = $1 and response_id = any($2::uuid[]) group by response_id`, [ctx.agency.id, rows.map((r) => r.id)])).map((c) => [c.response_id, c.n]));
  const sensitive = ctx.can('phi.sensitive');
  return {
    total: rows.length,
    columns: [...fields.values()].filter((f) => f.type !== 'hidden' || sensitive).map((f) => ({ key: f.key, label: tr(f.label, 'en') || f.key, type: f.type, sensitive: Boolean(f.sensitive) })),
    rows: rows.map((r) => ({
      id: r.id, number: String(r.number), member_id: String(r.member_id), member: String((r._labels as Record<string, string> | undefined)?.member_id ?? ''), status: String(r.status), put_away: Boolean(r.put_away_at), completed_at: (r.completed_at as string | null) ?? null, administered_on: r.administered_on ? String(r.administered_on).slice(0, 10) : null,
      version: Number(r.version), total_score: (r.total_score as number | null) ?? null, score_band: (r.score_band as string | null) ?? null, comments: counts.get(r.id) ?? 0,
      values: Object.fromEntries([...fields.values()].map((f) => { const v = answers.get(r.id)?.[f.key]; return [f.key, isEmpty(v) ? '' : f.sensitive && !sensitive ? 'Restricted' : displayValue(f, v)]; })),
    })),
  };
}

export interface QuestionSummary { key: string; label: string; answered: number; kind: 'counts' | 'number' | 'text'; counts?: Array<{ label: string; n: number }>; average?: number; min?: number; max?: number }
const CHOICES = ['single_choice', 'dropdown', 'multi_choice', 'yes_no', 'ranking', 'terms'];
const NUMBERS = ['number', 'currency', 'scale', 'slider', 'rating', 'calculated'];
export async function formSummary(ctx: Ctx, formId: string, q: ResultsQuery = {}): Promise<{ total: number; questions: QuestionSummary[] }> {
  const fields = await fieldsOf(ctx, formId);
  const rows = (await rowsOf(ctx, formId, q)).filter((r) => r.status !== 'draft');
  const answers = await answersOf(ctx, rows);
  const questions: QuestionSummary[] = [];
  for (const field of fields.values()) {
    if (field.sensitive && !ctx.can('phi.sensitive')) continue;
    const given = rows.map((r) => answers.get(r.id)?.[field.key]).filter((v) => !isEmpty(v));
    const base = { key: field.key, label: tr(field.label, 'en') || field.key, answered: given.length };
    if (CHOICES.includes(field.type)) {
      const options = field.type === 'yes_no' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : field.type === 'terms' ? [{ value: 'accepted', label: 'Accepted' }] : field.options ?? [];
      // A ranking counts first places.
      const picked = given.flatMap((v) => (field.type === 'ranking' ? [(v as unknown[])[0]] : Array.isArray(v) ? v : [v])).map(String);
      questions.push({ ...base, kind: 'counts', counts: options.map((o) => ({ label: tr(o.label), n: picked.filter((p) => p === String(o.value)).length })) });
    } else if (NUMBERS.includes(field.type) && given.every((v) => Number.isFinite(Number(v)))) {
      const n = given.map(Number);
      questions.push({ ...base, kind: 'number', ...(n.length ? { average: Math.round((n.reduce((s, x) => s + x, 0) / n.length) * 100) / 100, min: Math.min(...n), max: Math.max(...n) } : {}) });
    } else questions.push({ ...base, kind: 'text' });
  }
  return { total: rows.length, questions };
}

/** A file of the responses, with labels as read or the stored codes. Every export is written down. */
export async function exportResults(ctx: Ctx, formId: string, q: ResultsQuery & { format: 'csv' | 'xlsx' | 'pdf'; values: 'labels' | 'codes' }): Promise<{ name: string; mime: string; bytes: Buffer }> {
  assertExport(ctx, 'form_response');
  const form = await getRecord(ctx, 'form_definition', formId);
  const fields = [...(await fieldsOf(ctx, formId)).values()];
  const rows = await rowsOf(ctx, formId, q);
  const answers = await answersOf(ctx, rows);
  const sensitive = ctx.can('phi.sensitive');
  // A file of data: choices read as their labels, while dates and numbers stay in the form a spreadsheet can sort and add up.
  const AS_STORED = ['date', 'time', 'datetime', 'timestamp', 'number', 'currency'];
  const cell = (f: FormField, v: unknown) => (isEmpty(v) ? '' : f.sensitive && !sensitive ? 'Restricted' : q.values === 'labels' && (q.format === 'pdf' || !AS_STORED.includes(f.type)) ? displayValue(f, v) : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const table = [
    ['Form number', 'Member', 'Date given', 'Status', 'Version', 'Score', ...fields.map((f) => (q.values === 'labels' ? tr(f.label, 'en') || f.key : f.key))],
    ...rows.map((r) => [String(r.number), String((r._labels as Record<string, string> | undefined)?.member_id ?? ''), q.format === 'pdf' ? dayWords(r.administered_on) : String(r.administered_on ?? '').slice(0, 10), q.values === 'labels' ? STATUS_WORDS[String(r.status)] ?? String(r.status) : String(r.status), String(r.version), r.total_score == null ? '' : String(r.total_score), ...fields.map((f) => cell(f, answers.get(r.id)?.[f.key]))]),
  ];
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: rows.length, object: 'form_response', recordId: formId, recordLabel: String(form.name), summary: `Exported ${count(rows.length, 'response')} as ${q.format.toUpperCase()} with ${q.values}`, ip: ctx.ip, userAgent: ctx.userAgent });
  const name = `${String(form.key)}-${agencyToday(ctx)}.${q.format}`;
  // On paper a column nobody has anything in only takes room from the answers.
  const paper = () => { const score = table[0]!.indexOf('Score'); return table.slice(1).some((row) => row[score]) ? table : table.map((row) => row.filter((_, i) => i !== score)); };
  if (q.format === 'pdf') return { name, mime: 'application/pdf', bytes: await tablePdf(`${ctx.agency.name} · ${String(form.name)}`, paper()) };
  return q.format === 'csv'
    ? { name, mime: 'text/csv; charset=utf-8', bytes: Buffer.from(`\uFEFF${toCsv(table)}`) }
    : { name, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: await writeXlsx([{ name: 'Responses', rows: table }]) };
}

/** The table on landscape pages: the first columns that name the response repeat, the questions follow a few at a time, and long words wrap. */
/** How a response's status reads on the screen (the form_response_status list). */
const STATUS_WORDS: Record<string, string> = { draft: 'In progress', completed: 'Completed', signed: 'Signed', amended: 'Amended' };

async function tablePdf(title: string, table: string[][]): Promise<Buffer> {
  const doc = await PDFDocument.create(); doc.setTitle(simplified(title)); const tags = tagged(doc);
  const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const [head = [], ...body] = table; const KEEP = 2; const PER = 7; const WIDE = 792; const HIGH = 612; const EDGE = 36; const SIZE = 8;
  const groups: number[][] = [];
  for (let i = KEEP; i < head.length; i += PER) groups.push([...Array.from({ length: KEEP }, (_, k) => k), ...Array.from({ length: Math.min(PER, head.length - i) }, (_, k) => i + k)]);
  for (const columns of groups.length ? groups : [head.map((_, i) => i)]) {
    const width = (WIDE - EDGE * 2) / columns.length;
    let page = doc.addPage([WIDE, HIGH]); let y = HIGH - EDGE;
    tags.as('H1', () => drawLine(page, title, { x: EDGE, y, size: 11, font: bold })); y -= 20; tags.now('Table');
    const line = (cells: string[], face: typeof font) => {
      const wrapped = columns.map((c) => wrap(cells[c] ?? '', face, SIZE, width - 6).slice(0, 12));
      const tall = Math.max(1, ...wrapped.map((w) => w.length)) * (SIZE + 2) + 4;
      if (y - tall < EDGE) { page = doc.addPage([WIDE, HIGH]); y = HIGH - EDGE; if (face !== bold) tags.quiet(() => line(head, bold)); }
      tags.as('TR', () => wrapped.forEach((words, i) => tags.as(face === bold ? 'TH' : 'TD', () => words.forEach((w, n) => drawLine(page, w, { x: EDGE + i * width, y: y - n * (SIZE + 2), size: SIZE, font: face, width: width - 6 })))));
      y -= tall;
    };
    line(head, bold); for (const row of body) line(row, font); tags.now(null);
  }
  return Buffer.from(await saveTagged(doc));
}

// ---------- Comments ----------
const seen = async (ctx: Ctx, responseId: string) => getRecord(ctx, 'form_response', responseId);
export async function comments(ctx: Ctx, responseId: string) {
  await seen(ctx, responseId);
  return { comments: await query(`select id, by_name, at, body from form_comment where agency_id = $1 and response_id = $2 order by at`, [ctx.agency.id, responseId]) };
}
export async function addComment(ctx: Ctx, responseId: string, body: string) {
  await seen(ctx, responseId);
  if (!body.trim()) throw fieldError('body', 'Comment is required.');
  await query(`insert into form_comment (agency_id, response_id, by_id, by_name, at, body) values ($1,$2,$3,$4,$5,$6)`, [ctx.agency.id, responseId, ctx.user.id, ctx.user.name, now(), body.trim().slice(0, 4000)]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'form_response', recordId: responseId, summary: 'Added a comment', ip: ctx.ip, userAgent: ctx.userAgent });
  return comments(ctx, responseId);
}

/** Changes the answers of a completed, unsigned form where its form allows that. The earlier answers stay as a version. */
export async function correctResponse(ctx: Ctx, id: string, answers: Answers, reason: string) {
  assertCan(ctx, 'form_response.edit');
  const response = await getRecord(ctx, 'form_response', id);
  const form = await getRecord(ctx, 'form_definition', String(response.form_id), { system: true });
  if (response.status !== 'completed') throw badRequest(response.status === 'draft' ? 'This form is not completed yet.' : 'A signed form is changed only by an amendment.');
  if (!rulesOf(form).editAfterSubmit) throw badRequest('This form can’t be edited after submission. Add an amendment instead.');
  if (response.signature_request_id) throw badRequest('This form was sent for signature. Add an amendment instead.');
  if (reason.trim().length < 3) throw fieldError('reason', 'Reason is required.');
  const [version] = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, response.form_version_id]);
  if (!version) throw notFound('Form version');
  const def = version.definition; const current = (response.answers ?? {}) as Answers;
  const next = await checkLookups(ctx, def, current, keepGiven(def, current, answers));
  if (!ctx.can('phi.sensitive')) for (const f of allFields(def)) if (f.sensitive) next[f.key] = current[f.key];
  const { facts } = await formContext(ctx, String(response.member_id), response.episode_id as string | null);
  const evaluation = evaluateForm(def, next, { ctx: facts, today: todayOf(ctx) });
  if (!evaluation.complete) { const e = badRequest(evaluation.errors[0]!.message); Object.assign(e, { fields: evaluation.errors.map((x) => ({ path: x.field, message: x.message })) }); throw e; }
  const main = def.scoring?.[0] ? evaluation.scores[def.scoring[0].key] : undefined;
  const history = [...((response.history ?? []) as unknown[]).slice(-49), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, answers: current, reason: reason.trim() }];
  const final = finalAnswers(def, next, evaluation);
  const saved = await updateRecord(ctx, 'form_response', id, sys({ answers: final, history, scores: evaluation.scores, total_score: main?.value ?? null, score_band: main?.band ?? null, score_restricted: scoreRestricted(def, evaluation.values) }), { system: true, reason: reason.trim() });
  // The record's own history holds the answers as data. This line says in words which question changed, from what, to what.
  const said = (f: FormField, v: unknown) => (isEmpty(v) ? null : f.sensitive ? 'Restricted' : displayValue(f, v));
  const changed = allFields(def).filter((f) => isInput(f) && JSON.stringify(current[f.key] ?? null) !== JSON.stringify(final[f.key] ?? null));
  if (changed.length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'form_response', recordId: id, recordLabel: `${response.number} ${response.form_name}`, summary: `Corrected an answer: ${reason.trim()}`,
    changes: Object.fromEntries(changed.map((f) => [tr(f.label, 'en'), { from: said(f, current[f.key]), to: said(f, final[f.key]) }])), ip: ctx.ip, userAgent: ctx.userAgent });
  return saved;
}

export async function deleteResponse(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, 'form_response.delete');
  const response = await getRecord(ctx, 'form_response', id);
  if (['signed', 'amended'].includes(String(response.status)) || response.signature_status === 'signed') throw badRequest('A signed form cannot be deleted.');
  if (reason.trim().length < 3) throw fieldError('reason', 'Reason is required.');
  // This is the way that exists for an unsigned one: the general deletion refuses every completed form.
  await deleteRecord(ctx, 'form_response', id, { reason: reason.trim(), skipHooks: true });
  return { deleted: true };
}


/** An unfinished form that nobody goes on with is put away: it stays in the record to read, a new one can start, and it can be taken up again. Whoever may write on it may do this; it deletes nothing. */
export async function putAwayDraft(ctx: Ctx, id: string, away: boolean, reason?: string | null) {
  assertCan(ctx, 'form_response.edit');
  const response = await getRecord(ctx, 'form_response', id); const isAway = Boolean(response.put_away_at);
  if (response.status !== 'draft') throw badRequest('Only an unfinished form can be put away.');
  if (response.fill_source === 'member') throw badRequest('The member was asked to fill in this form. Cancel it where it was sent instead.');
  if (isAway === away) return { put_away: isAway };
  if (!away && response.category === 'assessment') {
    const [other] = await query(`select 1 from o_form_response where agency_id = $1 and member_id = $2 and form_id = $3 and id <> $4 and status = 'draft' and deleted_at is null and put_away_at is null and practice_mode is not true and (episode_id is not distinct from $5 or episode_id is null or $5::uuid is null) limit 1`, [ctx.agency.id, response.member_id, response.form_id, id, response.episode_id ?? null]);
    if (other) throw conflict('Another assessment is open for this member. Finish it or put it away first.');
  }
  await updateRecord(ctx, 'form_response', id, sys(away ? { put_away_at: now().toISOString(), put_away_by: ctx.user.id, put_away_reason: reason?.trim() || null } : { put_away_at: null, put_away_by: null, put_away_reason: null }), { system: true });
  return { put_away: away };
}
