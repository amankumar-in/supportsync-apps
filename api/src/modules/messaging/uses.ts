// What the product writes to members and helpers for, by itself or from a button that is not a conversation. Each use says once what the rules need to know about it.
import { query } from '../../db/client.js';
import type { Purpose } from './rules.js';

export interface SendUseRule { label: string; purpose: Purpose; /** May still go out after the member's case closed. */ afterClose: boolean; /** The product writes the words itself, and they say nothing about what it is. */ neutral?: true; /** False: goes to a number or address that nobody confirmed yet, as long as the member agreed. */ confirmed?: false }
export const SEND_USES = {
  appointment: { label: 'Appointment', purpose: 'operational', afterClose: false, confirmed: false },
  visit_invite: { label: 'Video visit link', purpose: 'operational', afterClose: false },
  signature_request: { label: 'Document to sign', purpose: 'action_prompt', afterClose: false },
  form_request: { label: 'Forms to complete', purpose: 'action_prompt', afterClose: false },
  signed_copy: { label: 'Signed copy', purpose: 'operational', afterClose: true },
  secure_notice: { label: 'New secure message', purpose: 'secure_prompt', afterClose: false },
  member_notice: { label: 'Something to review', purpose: 'action_prompt', afterClose: false, neutral: true },
  workflow_notice: { label: 'Notice from a workflow', purpose: 'operational', afterClose: false },
  outreach: { label: 'Outreach', purpose: 'operational', afterClose: false },
  pay_link: { label: 'Payment link', purpose: 'operational', afterClose: true },
  payment_receipt: { label: 'Receipt', purpose: 'operational', afterClose: true },
  autopay_failed: { label: 'Failed payment', purpose: 'operational', afterClose: true },
  member_statement: { label: 'Statement', purpose: 'operational', afterClose: true },
  records_ready: { label: 'Records request', purpose: 'operational', afterClose: true },
} as const satisfies Record<string, SendUseRule>;
export type SendUse = keyof typeof SEND_USES;
export const isSendUse = (v: unknown): v is SendUse => typeof v === 'string' && Object.hasOwn(SEND_USES, v);

/** The case the message belongs to is closed; without one, the member had cases and none is open. Somebody who never had a case is not closed. */
export async function caseIsClosed(agencyId: string, memberId: string, episodeId: string | null): Promise<boolean> {
  const rows = await query<{ stage: string | null }>(`select stage from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and ($3::uuid is null or id = $3)`, [agencyId, memberId, episodeId]);
  return rows.length > 0 && rows.every((r) => r.stage === 'closed');
}
