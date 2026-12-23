// Sticky notes on a member's chart, the member's photo, and the record of what was printed from a chart.
// Precedent: Epic sticky notes (one line of context for whoever opens the chart, private or for all staff).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { memberReach, addressLines } from './contact-use.js';
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord } from '../../platform/engine.js';
defineAction({
    name: 'list_sticky_notes', title: 'List sticky notes', effect: 'read', permission: ['member.view'], description: 'The sticky notes on one member’s chart that this person may see, newest first. Notes past their end date are left out.',
    input: z.object({ member_id: z.uuid('Member is required.').describe('The member.') }),
    run: async (ctx, i) => {
        await getRecord(ctx, 'member', i.member_id);
        const { records } = await listRecords(ctx, 'sticky_note', { filters: [{ field: 'member_id', op: 'eq', value: i.member_id }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 50 });
        const today = agencyToday(ctx);
        const names = new Map((await query(`select id, name from "user" where id = any($1::text[])`, [records.map((r) => r.created_by)])).map((u) => [u.id, u.name]));
        return { notes: records.filter((r) => !r.show_until || String(r.show_until).slice(0, 10) >= today).map((r) => ({ id: r.id, text: r.text, visibility: r.visibility, category: r.category ?? null, is_alert: r.is_alert === true, show_until: r.show_until, created_at: r.created_at, author: names.get(String(r.created_by)) ?? null, mine: r.created_by === ctx.user.id })) };
    },
});
defineAction({
    name: 'save_sticky_note', title: 'Save a sticky note', effect: 'change', permission: ['member.view'], description: 'Adds or changes a short reminder at the top of a member’s chart, for the writer only or for all staff who open the chart. Clinical facts belong in a note.',
    input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), note_id: z.uuid().optional().describe('The sticky note to change. Left out: a new one.'), text: z.string().trim().min(1, 'Text is required.').max(500, 'Use 500 characters or fewer.').describe('The reminder.'), visibility: z.enum(['staff', 'me']).default('staff').describe('staff: everyone who opens the chart. me: the writer only.'), show_until: z.iso.date().nullable().optional().describe('Last day it shows. Null: until removed.'), category: z.enum(['contact', 'access', 'billing', 'benefits', 'other']).nullable().optional().describe('What the note is about.'), is_alert: z.boolean().default(false).describe('Show it as an alert until a person dismisses it.') }),
    run: async (ctx, i) => {
        await getRecord(ctx, 'member', i.member_id);
        if (i.show_until && i.show_until < agencyToday(ctx))
            throw fieldError('show_until', 'Choose today or a later day.');
        if (i.is_alert && i.visibility === 'me')
            throw fieldError('is_alert', 'An alert is for all staff.');
        const values = { text: i.text, visibility: i.visibility, show_until: i.show_until ?? null, category: i.category ?? null, is_alert: i.is_alert };
        if (!i.note_id)
            return { note: await createRecord(ctx, 'sticky_note', { member_id: i.member_id, ...values }, { system: true }) };
        await own(ctx, i.note_id);
        return { note: await updateRecord(ctx, 'sticky_note', i.note_id, values, { system: true }) };
    },
});
async function own(ctx, id) { const note = await getRecord(ctx, 'sticky_note', id); if (note.created_by !== ctx.user.id && !ctx.can('setup.users'))
    throw forbidden('Only the person who wrote a sticky note can change it.'); return note; }
defineAction({
    name: 'delete_sticky_note', title: 'Remove a sticky note', effect: 'change', permission: ['member.view'], description: 'Removes a sticky note from the chart. The history keeps it.', input: z.object({ note_id: z.uuid('Sticky note is required.').describe('The sticky note.') }),
    run: async (ctx, i) => {
        // An alert is for everyone, so anyone who may edit the member can dismiss it; a note that is not an alert is the writer's.
        const note = await getRecord(ctx, 'sticky_note', i.note_id);
        if (!(note.is_alert === true && ctx.can('member.edit')))
            await own(ctx, i.note_id);
        await deleteRecord(ctx, 'sticky_note', i.note_id, { system: true });
        return { ok: true };
    },
});
defineAction({
    name: 'set_member_photo', title: 'Set a member’s photo', effect: 'change', permission: ['member.edit'], description: 'Uses a picture filed on the member as the photo on their chart, medication pass and check-in. Null removes the photo; the file stays.',
    input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), document_id: z.uuid().nullable().describe('A picture (JPG or PNG) in the member’s documents, or null.') }),
    run: async (ctx, i) => {
        if (i.document_id) {
            const doc = await getRecord(ctx, 'document', i.document_id);
            if (!/^image\/(jpeg|png|webp)$/.test(String(doc.mime ?? '')))
                throw fieldError('document_id', 'Choose a JPG or PNG picture.');
            const [linked] = await query(`select 1 from o_document d left join doc_link l on l.document_id = d.id where d.id = $1 and d.agency_id = $2 and (d.member_id::text = $3::text or (l.object = 'member' and l.record_id::text = $3::text)) limit 1`, [i.document_id, ctx.agency.id, i.member_id]);
            if (!linked)
                throw badRequest('File the picture on this member first.');
        }
        return { member: await updateRecord(ctx, 'member', i.member_id, { photo_id: i.document_id }) };
    },
});
defineAction({
    name: 'get_print_contact', title: 'Get the contact details that may be printed', effect: 'read', permission: ['member.view'], description: 'The address and phone numbers of one member that may stand on paper: a confidential address or number and a safety hold are left out, with the reason.',
    input: z.object({ member_id: z.uuid('Member is required.').describe('The member.') }),
    run: async (ctx, i) => {
        const reach = memberReach(await getRecord(ctx, 'member', i.member_id), 'print');
        return { address: reach.address ? addressLines(reach.address).join(', ') : null, address_why: reach.addressWhy ?? null, phone: reach.phone, phone_alt: reach.phoneAlt, phone_why: reach.phoneWhy ?? null };
    },
});
defineAction({
    name: 'record_chart_print', title: 'Record a chart print', effect: 'change', permission: ['member.view'], description: 'Keeps in the audit log that a face sheet, an activity list or a notes report was printed or exported, with the reason the page was opened.',
    input: z.object({ object: z.string().regex(/^[a-z_]+$/).max(60).describe('Record type, for example member.'), record_id: z.uuid().describe('The record.'), what: z.enum(['face_sheet', 'activity', 'notes']).describe('What was printed.') }),
    run: async (ctx, i) => {
        const record = await getRecord(ctx, i.object, i.record_id);
        await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'print', object: i.object, recordId: i.record_id, recordLabel: String(record._name ?? ''), summary: i.what === 'face_sheet' ? 'Printed the face sheet' : 'Printed the activity', ip: ctx.ip, userAgent: ctx.userAgent });
        return { ok: true };
    },
});
