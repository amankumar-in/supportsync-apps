// Loading and changing plan file setups (packaging profiles).
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { cencalStarter, checkProfile, statewideDefault } from './packaging.js';
import { FILE_KINDS, SCHEMA_VERSION } from './schema.js';
import { logEvent, todayIn } from './settings.js';
export const toProfile = (record) => ({
    status: record.status ?? 'not_confirmed',
    confirmationRef: record.confirmation_ref ?? null,
    files: (record.files ?? {}),
});
export const NOT_CONFIRMED_WARNING = 'This plan has not confirmed its file layout. The statewide DHCS layout is used in its place. Check with the plan before sending or relying on real files.';
/** Makes sure the agency has the DHCS reference layout, and a CenCal starting point when CenCal is one of its payers. */
export async function ensureDefaults(ctx) {
    const existing = await query(`select id, payer_id, is_reference from o_exchange_profile where agency_id = $1 and deleted_at is null`, [ctx.agency.id]);
    if (!existing.some((p) => p.is_reference)) {
        const base = statewideDefault();
        await createRecord(ctx, 'exchange_profile', {
            name: 'DHCS statewide layout', status: 'reference', is_reference: true, schema_version: SCHEMA_VERSION, files: base.files,
            notes: 'The layout DHCS publishes for every plan. It cannot be changed. Copy it to set up a plan.',
        }, { system: true });
    }
    const cencal = await query(`select id, name from o_payer where agency_id = $1 and deleted_at is null and name ilike '%cencal%' order by created_at limit 1`, [ctx.agency.id]);
    // A CenCal setup made before the return file carried member identity gets the proposed identity columns, once,
    // while it is still unconfirmed and nobody has added extra columns of their own.
    const older = cencal[0] ? await query(`select id, files from o_exchange_profile where agency_id = $1 and payer_id = $2 and deleted_at is null and status = 'not_confirmed'`, [ctx.agency.id, cencal[0].id]) : [];
    for (const p of older) {
        const rtf = p.files?.ECM_RTF;
        if (rtf && !(rtf.extraColumns ?? []).length)
            await updateRecord(ctx, 'exchange_profile', p.id, { files: { ...p.files, ECM_RTF: { ...rtf, extraColumns: cencalStarter().files.ECM_RTF.extraColumns } } }, { system: true, reason: 'Proposed member identity columns for the return file' });
    }
    if (cencal[0] && !existing.some((p) => p.payer_id === cencal[0].id)) {
        const starter = cencalStarter();
        await createRecord(ctx, 'exchange_profile', {
            name: `${cencal[0].name} files`, payer_id: cencal[0].id, status: 'not_confirmed', schema_version: SCHEMA_VERSION, files: starter.files,
            notes: 'Started from CenCal’s published quick reference (Form G): CSV files, file names and timing. CenCal’s column headers, column order and route for the return files are not known. Ask CenCal for its current templates, then record the confirmation here.',
        }, { system: true });
    }
}
export async function profileForPayer(ctx, payerId) {
    const [row] = await query(`select id from o_exchange_profile where agency_id = $1 and payer_id = $2 and deleted_at is null order by created_at limit 1`, [ctx.agency.id, payerId]);
    return row ? getRecord(ctx, 'exchange_profile', row.id, { system: true }) : null;
}
export async function requireProfile(ctx, payerId, profileId) {
    const record = profileId ? await getRecord(ctx, 'exchange_profile', profileId, { system: true }) : await profileForPayer(ctx, payerId);
    if (!record)
        throw badRequest('This plan has no file setup yet. Create one in Plan setups (it starts as a copy of the statewide layout).');
    return record;
}
/** A new plan is onboarded by copying the statewide layout (or another plan's setup) and adjusting it. */
export async function createProfile(ctx, input) {
    const [dup] = await query(`select id from o_exchange_profile where agency_id = $1 and payer_id = $2 and deleted_at is null`, [ctx.agency.id, input.payerId]);
    if (dup)
        throw conflict('This plan already has a file setup. Open it to make changes.');
    await ensureDefaults(ctx);
    const [sourceRow] = input.copyFromId
        ? await query(`select id from o_exchange_profile where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, input.copyFromId])
        : await query(`select id from o_exchange_profile where agency_id = $1 and is_reference = true and deleted_at is null limit 1`, [ctx.agency.id]);
    if (!sourceRow)
        throw notFound('The setup to copy');
    const source = await getRecord(ctx, 'exchange_profile', sourceRow.id, { system: true });
    const files = structuredClone((source.files ?? {}));
    // Timing and agreements belong to the plan they were made with, so a copy starts without them.
    for (const kind of FILE_KINDS) {
        const spec = files[kind];
        if (!spec)
            continue;
        for (const cadence of spec.cadences ?? [])
            cadence.confirmed = false;
        for (const extra of spec.extraColumns ?? [])
            extra.agreementRef = '';
    }
    const record = await createRecord(ctx, 'exchange_profile', { name: input.name, payer_id: input.payerId, status: 'not_confirmed', schema_version: SCHEMA_VERSION, files, copied_from_id: source.id }, { system: true });
    await logEvent(ctx, null, 'profile_created', `Created the file setup "${input.name}" as a copy of "${String(source.name)}".`, { profileId: record.id });
    return record;
}
export async function updateProfile(ctx, id, patch) {
    const record = await getRecord(ctx, 'exchange_profile', id, { system: true });
    if (record.is_reference)
        throw badRequest('The DHCS statewide layout cannot be changed. Copy it to set up a plan.');
    const files = { ...(record.files ?? {}), ...(patch.files ?? {}) };
    const next = { status: record.status, confirmationRef: record.confirmation_ref, files };
    // The layout must follow the rules whatever its status; the note of where it was confirmed is checked when it is confirmed.
    const problems = checkProfile({ ...next, status: 'not_confirmed' });
    if (problems.length)
        throw badRequest(problems[0]);
    const layoutChanged = patch.files !== undefined && JSON.stringify(files) !== JSON.stringify(record.files ?? {});
    const saved = await updateRecord(ctx, 'exchange_profile', id, {
        ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.notes !== undefined ? { notes: patch.notes } : {}), files,
        // A confirmed setup that is changed is no longer what the plan confirmed.
        ...(layoutChanged && record.status === 'confirmed' ? { status: 'not_confirmed', confirmation_ref: null, confirmed_on: null, confirmed_by: null } : {}),
    }, { system: true });
    if (layoutChanged)
        await logEvent(ctx, null, 'profile_changed', `Changed the file setup "${String(saved.name)}"${record.status === 'confirmed' ? '. It is no longer marked as confirmed by the plan' : ''}.`, { profileId: id });
    return saved;
}
export async function confirmProfile(ctx, id, input) {
    const record = await getRecord(ctx, 'exchange_profile', id, { system: true });
    if (record.is_reference)
        throw badRequest('The DHCS statewide layout is a reference and is not confirmed by a plan.');
    const problems = checkProfile({ ...toProfile(record), status: 'confirmed', confirmationRef: input.confirmationRef });
    if (problems.length)
        throw badRequest(problems[0]);
    const saved = await updateRecord(ctx, 'exchange_profile', id, { status: 'confirmed', confirmation_ref: input.confirmationRef.trim(), confirmed_on: input.confirmedOn ?? todayIn(ctx.agency.timezone, now()), confirmed_by: ctx.user.id }, { system: true });
    await logEvent(ctx, null, 'profile_confirmed', `Recorded that the plan confirmed the file setup "${String(saved.name)}": ${input.confirmationRef.trim()}`, { profileId: id });
    return saved;
}
export async function unconfirmProfile(ctx, id) {
    const record = await getRecord(ctx, 'exchange_profile', id, { system: true });
    if (record.status !== 'confirmed')
        return record;
    const saved = await updateRecord(ctx, 'exchange_profile', id, { status: 'not_confirmed', confirmation_ref: null, confirmed_on: null, confirmed_by: null }, { system: true });
    await logEvent(ctx, null, 'profile_unconfirmed', `Marked the file setup "${String(saved.name)}" as not confirmed.`, { profileId: id });
    return saved;
}
