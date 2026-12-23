// An address linked to a family member or helper follows that record: a corrected name or phone is corrected in both places.
import { query } from '../../db/client.js';
import { onRecordEvent, updateRecord } from '../../platform/engine.js';
onRecordEvent(async ({ type, ctx, object, record }) => {
    if (object !== 'member_contact' || type !== 'updated')
        return;
    const linked = await query(`select id from o_member_address where agency_id = $1 and contact_id = $2 and deleted_at is null`, [ctx.agency.id, record.id]);
    // Saving the link again takes the current values (the address's own rule).
    for (const row of linked)
        await updateRecord(ctx, 'member_address', row.id, { contact_id: record.id }, { system: true, reason: 'The family member or helper was changed' });
});
