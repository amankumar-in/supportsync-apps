import { act } from '../cards/data';
import type { Subject } from './api';

export interface BlankForm { id: string; title: string; kind: string; number: string | null; edition: string; language: string | null; source: string; file_name: string; added_by_name: string; added_at: string; checked_on: string | null; checked_by_name: string | null; retired_at: string | null }
export interface HandFile { id: string; name: string }
export type HandStep = 'attached' | 'filled' | 'signed' | 'sent' | 'receipt' | 'accepted' | 'rejected';
export interface HandForm {
  by_hand: true; id: string; number: string; title: string; kind: string; kind_label: string; status: string; version: number; notice: string;
  payer: { id: string; name: string; portal: string | null; route: string | null }; member: { id: string; name: string } | null; referral: { id: string; number: string } | null; episode: { id: string; number: string } | null;
  blank: BlankForm & { newer: boolean }; steps: Array<{ step: HandStep; label: string; on: string; by: string; at: string; note: string | null; via: string | null; reference: string | null; document: HandFile | null; proof: HandFile | null }>; next: HandStep[];
  signed: { by: string; how: string; sha256: string; unchanged: boolean } | null; due: { receipt: string | null; receipt_late: boolean; answer: string | null; answer_late: boolean; days: { receipt: number | null; answer: number | null }; confirmed: string | null };
  answer: { value: 'accepted' | 'rejected' | 'no_answer'; on: string; reference: string | null; note: string | null } | null; review: { status: 'pending' | 'approved' | 'returned' | null; by: string | null; asked_by: string | null; comment: string | null } | null; correction: { of: string; reason: string } | null;
  versions: Array<{ id: string; number: string; version: number; status: string; answer: string | null; reason: string | null }>; tasks: Array<{ id: string; subject: string; due: string | null; done: boolean; assignee: string | null }>; authorization: { id: string; number: string; status: string } | null; ask_authorization: 'case' | 'here' | null; can_edit: boolean;
}
export interface Method { key: string; label: string; way: 'electronic' | 'waiting' | 'by_hand' | 'none'; detail: string | null; field: string | null; /** Or the kind of work in the route register, with what is chosen and what it can go by. */ transaction?: 'authorization' | 'remit_in'; value?: string | null; choices?: Array<{ value: string; label: string }>; open: number; path: string }
export const startByHand = (blankId: string, s: Subject) => act<{ id: string; created: boolean }>('start_plan_form_by_hand', { blank_id: blankId, member_id: s.memberId ?? null, referral_id: s.referralId ?? null, episode_id: s.episodeId ?? null });
export const HAND_STATUS: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' | 'info' | 'none' }> = { draft: { label: 'In progress', tone: 'none' }, finalized: { label: 'Signed', tone: 'info' }, sent: { label: 'Sent, no receipt', tone: 'warn' }, acknowledged: { label: 'Received', tone: 'info' }, rejected: { label: 'Rejected by the plan', tone: 'bad' }, superseded: { label: 'Superseded', tone: 'none' }, cancelled: { label: 'Canceled', tone: 'none' } };
export const handStatus = (f: { status: string; answer?: string | null }) => (f.answer === 'accepted' ? { label: 'Accepted', tone: 'good' as const } : f.answer === 'no_answer' ? { label: 'No answer', tone: 'none' as const } : HAND_STATUS[f.status] ?? { label: f.status, tone: 'none' as const });
