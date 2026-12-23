// Every compliance register works the same way: the server says which steps are open on a record, what each step asks
// for and who may take it; a step writes the record, its own line in the step history, and the next person's task.
import { now } from '../../lib/clock.js';
import { query } from '../../db/client.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import { closeTask, createTask, notify, sysUpdate } from '../clinical/common.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { textToPdf } from '../documents/pdf.js';
import { agencyToday } from '../../lib/agency-date.js';
import { settingsFor } from './settings.js';
export const manages = (ctx) => ctx.can('compliance.manage');
export const PATHS = { grievance: '/compliance/grievances', incident_report: '/compliance/incidents', privacy_incident: '/compliance/privacy', records_request: '/compliance/records', corrective_action: '/o/corrective_action', compliance_duty: '/o/compliance_duty' };
export const pathOf = (object, id) => `${PATHS[object] ?? '/compliance'}/${id}`;
/** A task for a compliance item. It names the item by its number only and stays off the member's record. */
export const giveTask = async (ctx, object, r, step, subject, assignee, due, priority = 'normal') => {
    if (!assignee)
        return;
    await createTask(ctx, { subject: `${subject} ${String(r.number ?? '')}`.trim(), assignee_id: assignee, due_date: due, source: 'Compliance', source_key: `${object}:${r.id}:${step}`, priority });
};
export const endTask = (ctx, object, id, step) => closeTask(ctx, `${object}:${id}:${step}`);
export async function endAllTasks(ctx, object, id) {
    const rows = await query(`select source_key from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, `${object}:${id}:`]);
    for (const row of rows)
        await closeTask(ctx, row.source_key);
}
export const tell = (ctx, userId, object, id) => notify(ctx, userId, 'A compliance item needs your attention', 'Open it to see what is needed.', pathOf(object, id));
const day = /^\d{4}-\d{2}-\d{2}$/;
/** Checks what a person typed in a step against what the step asks for. */
export async function readAnswers(ctx, asks, raw) {
    const out = {};
    for (const f of asks) {
        if (f.visibleWhen && !f.visibleWhen.in.includes(raw[f.visibleWhen.field])) {
            out[f.key] = null;
            continue;
        }
        let v = raw[f.key];
        if (typeof v === 'string')
            v = v.trim();
        if (v === undefined || v === '' || v === null || (Array.isArray(v) && !v.length)) {
            if (f.required)
                throw badRequest(`${f.label} is required.`);
            out[f.key] = null;
            continue;
        }
        if (f.type === 'boolean') {
            if (f.required && v !== true)
                throw badRequest(`${f.label} is required.`);
            v = v === true;
        }
        if (f.type === 'date') {
            if (typeof v !== 'string' || !day.test(v) || Number.isNaN(Date.parse(v)))
                throw badRequest(`${f.label}: enter a valid date.`);
            if (f.max === 0 && v > agencyToday(ctx))
                throw badRequest(`${f.label} cannot be in the future.`);
        }
        if (f.type === 'datetime') {
            const d = new Date(String(v));
            if (Number.isNaN(d.getTime()))
                throw badRequest(`${f.label}: enter a valid date and time.`);
            if (f.max === 0 && d > now())
                throw badRequest(`${f.label} cannot be in the future.`);
            v = d.toISOString();
        }
        if (f.type === 'number' || f.type === 'currency') {
            v = Number(v);
            if (!Number.isFinite(v) || v < (f.min ?? 0))
                throw badRequest(`${f.label}: enter a number of ${f.min ?? 0} or more.`);
        }
        if (f.type === 'picklist' && !(await picklistOptions(ctx.agency.id, f.picklist)).some((o) => o.value === v))
            throw badRequest(`${f.label}: choose one of the options.`);
        if (f.choices && !f.choices.includes(String(v)))
            throw badRequest(`${f.label}: choose one of the options.`);
        if (f.type === 'user' && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, v])).length)
            throw badRequest(`${f.label}: choose a person who works at the agency.`);
        if (['text', 'textarea'].includes(f.type) && String(v).length > (f.maxLength ?? 20_000))
            throw badRequest(`${f.label} is too long.`);
        out[f.key] = v;
    }
    return out;
}
export const runStep = async (ctx, object, steps, id, key, raw) => takeStep(ctx, object, steps, id, key, raw, await settingsFor(ctx.agency.id));
export async function takeStep(ctx, object, steps, id, key, raw, s) {
    const r = await getRecord(ctx, object, id);
    const step = steps.find((x) => x.key === key);
    if (!step)
        throw badRequest('This step does not exist.');
    if (r.subject_user_id && r.subject_user_id === ctx.user.id)
        throw forbidden('You cannot work on an item about yourself.');
    if (!step.open(r, ctx, s))
        throw conflict('This step is not open. Reload to see where the item is now.');
    const v = await readAnswers(ctx, step.asks ? await step.asks(r, ctx, s) : [], raw);
    const result = (await step.run(ctx, r, v, s)) ?? {};
    const line = { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, step: key, label: step.label, note: result.note ?? null };
    const [fresh] = await query(`select steps from o_${object} where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
    const record = await sysUpdate(ctx, object, id, { ...(result.patch ?? {}), steps: [...(fresh?.steps ?? []), line] }, step.label);
    return { record, go: result.go };
}
export const openSteps = async (ctx, steps, r) => listSteps(ctx, steps, r, await settingsFor(ctx.agency.id));
export async function listSteps(ctx, steps, r, s) {
    if (r.subject_user_id && r.subject_user_id === ctx.user.id)
        return [];
    const out = [];
    for (const x of steps)
        if (x.open(r, ctx, s))
            out.push({ key: x.key, label: x.label, primary: typeof x.primary === 'function' ? x.primary(r) : x.primary === true, danger: x.danger === true, warning: x.warning ?? null, asks: x.asks ? await x.asks(r, ctx, s) : [] });
    return out;
}
/** A letter a named person wrote or approved, filed with the item and never on the member's chart. */
export async function fileLetter(ctx, object, r, title, body) {
    const pdf = await textToPdf({ title, body: `# ${title}\n\n${body}\n\n${ctx.user.name}\n${ctx.membership.title ?? ''}\n${ctx.agency.name}`, agencyName: ctx.agency.name, footer: String(r.number ?? '') });
    const doc = await createDocumentFromBuffer(ctx, pdf, { name: `${title} ${String(r.number ?? '')} ${agencyToday(ctx)}.pdf`, mime: 'application/pdf', kind: 'generated', source: 'template', documentDate: agencyToday(ctx), links: [{ object, recordId: r.id }], text: body });
    return doc.id;
}
export const logRead = (ctx, object, r, summary, reason) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object, recordId: r.id, recordLabel: String(r.number ?? ''), summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
/** Corrective actions still open on an item. */
export const openActions = async (ctx, field, id) => (await query(`select count(*)::int as n from o_corrective_action where agency_id = $1 and "${field}" = $2 and deleted_at is null and status in ('open','done')`, [ctx.agency.id, id]))[0].n;
export const personName = async (id) => (id ? (await query(`select name from "user" where id = $1`, [id]))[0]?.name ?? '' : '');
