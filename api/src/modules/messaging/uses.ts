// What the product writes to members and helpers for, by itself or from a button that is not a conversation. Each use says once what the rules need to know about it.
import { query } from '../../db/client.js';
import type { DiscreetWay } from './discreet.js';
import type { Scope } from '../portal/access.js';
import type { NoticeEvent, Purpose, Topic } from './rules.js';

export interface SendUseRule { /** The words hold a code: the record never shows them, and they are dropped once sent. */ secret?: boolean; label: string; purpose: Purpose; /** What the member's agreement to texts must name. */ topic: Topic; /** What a member with discreet notifications gets in place of the words (discreet.ts). */ discreet: DiscreetWay; /** What it is about, for the choices of the member (notices.ts). Null: no choice of its own. */ event: NoticeEvent | null; /** What staff tell the member instead, when the member is staff-assisted. */ tell: string; /** May still go out after the member's case closed. */ afterClose: boolean; /** The product writes the words itself, and they say nothing about what it is. */ neutral?: true; /** A direct answer to what the person just did or asked for: the daily and weekly limits neither stop it nor count it. */ answers?: true; /** When it may not go out, somebody calls the member: one task for their care manager. */ callInstead?: true; /** False: goes to a number or address that nobody confirmed yet, as long as the member agreed. */ confirmed?: false; /** Answers the number or address that wrote a moment ago, like the answer to HELP: nobody needs to have agreed to texts first. STOP, a safety hold and an unsafe number still keep it back. */ toWriter?: true }
export const SEND_USES = {
  appointment: { label: 'Appointment', purpose: 'operational', topic: 'appointments', discreet: 'link', event: 'appointment', tell: 'an appointment', afterClose: false, confirmed: false, callInstead: true },
  visit_invite: { label: 'Video visit link', purpose: 'operational', topic: 'appointments', discreet: 'link', event: 'appointment', tell: 'a video visit', afterClose: false, answers: true },
  signature_request: { label: 'Document to sign', purpose: 'action_prompt', topic: 'todos', discreet: 'link', event: 'todo', tell: 'a document to sign', afterClose: false },
  form_request: { label: 'Forms to complete', purpose: 'action_prompt', topic: 'todos', discreet: 'link', event: 'todo', tell: 'forms to complete', afterClose: false },
  document_request: { label: 'Document to send in', purpose: 'action_prompt', topic: 'todos', discreet: 'link', event: 'todo', tell: 'a document to send in', afterClose: false },
  /** “We received your form”: an answer to what the person did a moment ago, not something to review. */
  form_received: { label: 'Form received', purpose: 'operational', topic: 'conversation', discreet: 'none', event: null, tell: 'that their form arrived', afterClose: true, answers: true },
  signed_copy: { label: 'Signed copy', purpose: 'operational', topic: 'todos', discreet: 'site', event: 'document', tell: 'a signed copy', afterClose: true, answers: true },
  security_notice: { label: 'Sign-in security', purpose: 'operational', topic: 'conversation', discreet: 'site', event: null, tell: 'a change to their sign-in', afterClose: true, answers: true },
  /** To the phone or email that was on the record, when it is replaced: neutral, and it says nothing of the new one (COMP-164). */
  contact_notice: { label: 'Contact details changed', purpose: 'operational', topic: 'conversation', discreet: 'call', event: null, tell: 'a change to their phone number or email', afterClose: true, answers: true },
  sign_in_code: { label: 'Sign-in code', purpose: 'operational', topic: 'conversation', discreet: 'code', event: null, tell: 'a sign-in code', afterClose: true, answers: true, secret: true },
  secure_notice: { label: 'New secure message', purpose: 'secure_prompt', topic: 'secure_notice', discreet: 'site', event: 'message', tell: 'a new secure message', afterClose: false },
  /** The invitation to the member website by text (PORT-014): the agency's name, the single-use link and how to stop, nothing else. */
  portal_invite: { label: 'Website invitation', purpose: 'operational', topic: 'todos', discreet: 'link', event: null, tell: 'an invitation to the member website', afterClose: false, secret: true },
  member_notice: { label: 'Something to review', purpose: 'action_prompt', topic: 'todos', discreet: 'site', event: 'todo', tell: 'something to review', afterClose: false, neutral: true },
  workflow_notice: { label: 'Notice from a workflow', purpose: 'operational', topic: 'notices', discreet: 'call', event: null, tell: 'a notice from the agency', afterClose: false },
  rule_reply: { label: 'Automatic reply by a rule', purpose: 'operational', topic: 'conversation', discreet: 'none', event: null, tell: 'a reply', afterClose: false, answers: true },
  away_reply: { label: 'Automatic reply while away', purpose: 'operational', topic: 'conversation', discreet: 'none', event: null, tell: 'a reply', afterClose: true, answers: true },
  after_hours: { label: 'After-hours reply', purpose: 'operational', topic: 'conversation', discreet: 'none', event: null, tell: 'a reply', afterClose: true, answers: true },
  /** 911, 988 and the agency's crisis line, to somebody who wrote that they or someone else may be in danger (crisis/help.ts). */
  crisis_help: { label: 'How to get help now', purpose: 'operational', topic: 'conversation', discreet: 'call', event: null, tell: 'how to get help now', afterClose: true, answers: true, confirmed: false, toWriter: true },
  outreach: { label: 'Outreach', purpose: 'operational', topic: 'conversation', discreet: 'call', event: null, tell: 'an outreach message', afterClose: false },
  pay_link: { label: 'Payment link', purpose: 'operational', topic: 'billing', discreet: 'link', event: 'bill', tell: 'a payment link', afterClose: true, answers: true },
  payment_receipt: { label: 'Receipt', purpose: 'operational', topic: 'billing', discreet: 'site', event: 'bill', tell: 'a receipt', afterClose: true, answers: true },
  autopay_failed: { label: 'Failed payment', purpose: 'operational', topic: 'billing', discreet: 'site', event: 'bill', tell: 'a payment that did not go through', afterClose: true },
  member_statement: { label: 'Statement', purpose: 'operational', topic: 'billing', discreet: 'site', event: 'bill', tell: 'a statement', afterClose: true },
  records_ready: { label: 'Records or letter ready', purpose: 'operational', topic: 'todos', discreet: 'site', event: 'document', tell: 'a records request', afterClose: true, neutral: true, answers: true },
  resources: { label: 'Community resources', purpose: 'operational', topic: 'conversation', discreet: 'site', event: null, tell: 'community resources', afterClose: true, answers: true },
} as const satisfies Record<string, SendUseRule>;
export type SendUse = keyof typeof SEND_USES;
export const isSendUse = (v: unknown): v is SendUse => typeof v === 'string' && Object.hasOwn(SEND_USES, v);

/** The case the message belongs to is closed; without one, the member had cases and none is open. Somebody who never had a case is not closed. */
export async function caseIsClosed(agencyId: string, memberId: string, episodeId: string | null): Promise<boolean> {
  const rows = await query<{ stage: string | null }>(`select stage from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and ($3::uuid is null or id = $3)`, [agencyId, memberId, episodeId]);
  return rows.length > 0 && rows.every((r) => r.stage === 'closed');
}

const PART: Record<NoticeEvent, Scope> = { todo: 'todos', appointment: 'appointments', message: 'messages', document: 'documents', bill: 'billing' };
/** The part of the record a message to a helper is about, for the one visibility check. Null: it is about their own sign-in, not about the member. */
export function partOf(use: SendUse | undefined, notice?: NoticeEvent): Scope | null {
  if (!use) return 'messages'; const rule: SendUseRule = SEND_USES[use]; if (!rule.event && !notice) return ['sign_in_code', 'security_notice', 'portal_invite'].includes(use) ? null : 'messages';
  // An answer to what the helper did a moment ago, and a payment they make for the member, need only the permission to be written to.
  return rule.answers || use === 'autopay_failed' ? 'messages' : PART[notice ?? rule.event!];
}
