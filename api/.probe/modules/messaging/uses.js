// What the product writes to members and helpers for, by itself or from a button that is not a conversation. Each use says once what the rules need to know about it.
import { query } from '../../db/client.js';
export const SEND_USES = {
    appointment: { label: 'Appointment', purpose: 'operational', topic: 'appointments', afterClose: false, confirmed: false, callInstead: true },
    visit_invite: { label: 'Video visit link', purpose: 'operational', topic: 'appointments', afterClose: false, answers: true },
    signature_request: { label: 'Document to sign', purpose: 'action_prompt', topic: 'todos', afterClose: false },
    form_request: { label: 'Forms to complete', purpose: 'action_prompt', topic: 'todos', afterClose: false },
    signed_copy: { label: 'Signed copy', purpose: 'operational', topic: 'todos', afterClose: true, answers: true },
    sign_in_code: { label: 'Sign-in code', purpose: 'operational', topic: 'conversation', afterClose: true, answers: true },
    secure_notice: { label: 'New secure message', purpose: 'secure_prompt', topic: 'secure_notice', afterClose: false },
    member_notice: { label: 'Something to review', purpose: 'action_prompt', topic: 'todos', afterClose: false, neutral: true },
    workflow_notice: { label: 'Notice from a workflow', purpose: 'operational', topic: 'notices', afterClose: false },
    outreach: { label: 'Outreach', purpose: 'operational', topic: 'conversation', afterClose: false },
    pay_link: { label: 'Payment link', purpose: 'operational', topic: 'billing', afterClose: true, answers: true },
    payment_receipt: { label: 'Receipt', purpose: 'operational', topic: 'billing', afterClose: true, answers: true },
    autopay_failed: { label: 'Failed payment', purpose: 'operational', topic: 'billing', afterClose: true },
    member_statement: { label: 'Statement', purpose: 'operational', topic: 'billing', afterClose: true },
    records_ready: { label: 'Records request', purpose: 'operational', topic: 'todos', afterClose: true },
};
export const isSendUse = (v) => typeof v === 'string' && Object.hasOwn(SEND_USES, v);
/** The case the message belongs to is closed; without one, the member had cases and none is open. Somebody who never had a case is not closed. */
export async function caseIsClosed(agencyId, memberId, episodeId) {
    const rows = await query(`select stage from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and ($3::uuid is null or id = $3)`, [agencyId, memberId, episodeId]);
    return rows.length > 0 && rows.every((r) => r.stage === 'closed');
}
