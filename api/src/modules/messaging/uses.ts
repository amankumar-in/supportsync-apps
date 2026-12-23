// What the product writes to members and helpers for, by itself or from a button that is not a conversation. Each use says once what the rules need to know about it.
import { query } from '../../db/client.js';
import type { Purpose, Topic } from './rules.js';

export interface SendUseRule { /** The words hold a code: the record never shows them, and they are dropped once sent. */ secret?: boolean; label: string; purpose: Purpose; /** What the member's agreement to texts must name. */ topic: Topic; /** May still go out after the member's case closed. */ afterClose: boolean; /** The product writes the words itself, and they say nothing about what it is. */ neutral?: true; /** A direct answer to what the person just did or asked for: the daily and weekly limits neither stop it nor count it. */ answers?: true; /** When it may not go out, somebody calls the member: one task for their care manager. */ callInstead?: true; /** False: goes to a number or address that nobody confirmed yet, as long as the member agreed. */ confirmed?: false }
export const SEND_USES = {
  appointment: { label: 'Appointment', purpose: 'operational', topic: 'appointments', afterClose: false, confirmed: false, callInstead: true },
  visit_invite: { label: 'Video visit link', purpose: 'operational', topic: 'appointments', afterClose: false, answers: true },
  signature_request: { label: 'Document to sign', purpose: 'action_prompt', topic: 'todos', afterClose: false },
  form_request: { label: 'Forms to complete', purpose: 'action_prompt', topic: 'todos', afterClose: false },
  signed_copy: { label: 'Signed copy', purpose: 'operational', topic: 'todos', afterClose: true, answers: true },
  security_notice: { label: 'Sign-in security', purpose: 'operational', topic: 'conversation', afterClose: true, answers: true },
  sign_in_code: { label: 'Sign-in code', purpose: 'operational', topic: 'conversation', afterClose: true, answers: true, secret: true },
  secure_notice: { label: 'New secure message', purpose: 'secure_prompt', topic: 'secure_notice', afterClose: false },
  member_notice: { label: 'Something to review', purpose: 'action_prompt', topic: 'todos', afterClose: false, neutral: true },
  workflow_notice: { label: 'Notice from a workflow', purpose: 'operational', topic: 'notices', afterClose: false },
  outreach: { label: 'Outreach', purpose: 'operational', topic: 'conversation', afterClose: false },
  pay_link: { label: 'Payment link', purpose: 'operational', topic: 'billing', afterClose: true, answers: true },
  payment_receipt: { label: 'Receipt', purpose: 'operational', topic: 'billing', afterClose: true, answers: true },
  autopay_failed: { label: 'Failed payment', purpose: 'operational', topic: 'billing', afterClose: true },
  member_statement: { label: 'Statement', purpose: 'operational', topic: 'billing', afterClose: true },
  records_ready: { label: 'Records request', purpose: 'operational', topic: 'todos', afterClose: true },
} as const satisfies Record<string, SendUseRule>;
export type SendUse = keyof typeof SEND_USES;
export const isSendUse = (v: unknown): v is SendUse => typeof v === 'string' && Object.hasOwn(SEND_USES, v);

/** The case the message belongs to is closed; without one, the member had cases and none is open. Somebody who never had a case is not closed. */
export async function caseIsClosed(agencyId: string, memberId: string, episodeId: string | null): Promise<boolean> {
  const rows = await query<{ stage: string | null }>(`select stage from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and ($3::uuid is null or id = $3)`, [agencyId, memberId, episodeId]);
  return rows.length > 0 && rows.every((r) => r.stage === 'closed');
}
