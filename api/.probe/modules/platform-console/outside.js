// The last check at every door to the outside. A demo, trial, practice or template agency, and one without a signed BAA on record, reaches nobody: no text, email, call,
// fax, file, claim, question to a payer, registry report or webhook, whatever service is connected and whatever another check decided before. An agency that was
// never given a kind counts as a demo. Each door asks here itself, right before the connection is opened; a test lists the doors (outside.test.ts).
import { query } from '../../db/client.js';
import { HttpError } from '../../lib/errors.js';
import { isFictionalOnly, platformInfo } from './tenant-info.js';
/** Read from the database each time: a caller may hold a row from before the agency changed. A question that fails is passed on, and nothing leaves. */
export async function reachesOutside(agencyId, door) {
    const [agency] = await query(`select settings from agency where id = $1`, [agencyId]);
    if (!agency)
        return false;
    if (!isFictionalOnly(agency))
        return true;
    // SupportSync's own workspace holds no members. It writes to the people who ask about the product.
    return ['text', 'email'].includes(door) && platformInfo(agency).kind === 'production' && platformInfo(agency).company;
}
export async function beforeLeaving(agencyId, door) {
    if (!(await reachesOutside(agencyId, door)))
        throw new HttpError(409, 'fictional', 'This agency holds fictional records only, so nothing was sent.');
}
/** The only emails a demo or practice agency really sends: its own staff's way in. Never to a member or helper. */
export async function isStaffSignIn(row) {
    if (row.kind === 'staff_invitation' || row.kind === 'invitation')
        return true;
    return row.kind === 'password_reset' && Boolean(row.user_id) && (await query(`select 1 from membership where user_id = $1 and agency_id = $2`, [row.user_id, row.agency_id])).length > 0;
}
