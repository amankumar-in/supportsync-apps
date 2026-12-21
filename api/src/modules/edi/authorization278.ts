// X12 278 Health Care Services Review (005010X217): the electronic authorization request (flow step e_req) and the
// payer's answer (e_d2, e_rec). The request is built from the authorization record, the member, the agency and the
// payer's envelope IDs; the answer is matched back by the trace number we sent (our authorization number) and updates
// the authorization's status, the plan's reference number, the approved dates and units. CenCal's published companion
// guide does not list 278 yet, so for CenCal it stays a file for a person until the plan offers it.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { parseX12 } from '../billing/x12.js';
import type { Envelope } from './adapter.js';

const clean = (v: unknown, max = 60) => String(v ?? '').toUpperCase().replace(/[~*:^\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const ymd = (v: unknown) => String(v ?? '').slice(0, 10).replace(/-/g, '');
const pad = (v: string, n: number) => v.padEnd(n, ' ').slice(0, n);

export interface Request278 { authorization: RecordRow; member: RecordRow; payer: RecordRow; agency: { name: string; npi: string | null }; envelope: Envelope; control: number; at?: Date }

/** The 278 request file for one authorization (one patient event, one service line). */
export function build278(r: Request278): string {
  const at = r.at ?? now();
  const date = at.toISOString().slice(0, 10).replace(/-/g, '');
  const time = at.toISOString().slice(11, 16).replace(':', '');
  const ctl = String(r.control).padStart(9, '0');
  const seg = (...el: Array<string | number | null | undefined>) => `${el.map((x) => String(x ?? '')).join('*').replace(/\*+$/, '')}~`;
  const a = r.authorization;
  const trace = clean(a.number, 50);
  const [code, ...mods] = [String(a.service_code ?? 'G9008'), ...String(a.modifiers ?? '').split(/[\s,]+/).filter(Boolean)];
  const body = [
    seg('ST', '278', '0001', '005010X217'),
    seg('BHT', '0007', '13', trace, date, time),
    seg('HL', '1', '', '20', '1'), seg('NM1', 'X3', '2', clean(r.payer.name), '', '', '', '', 'PI', clean(r.payer.payer_id ?? r.envelope.receiverId, 80)),
    seg('HL', '2', '1', '21', '1'), seg('NM1', '1P', '2', clean(r.agency.name), '', '', '', '', 'XX', clean(r.agency.npi, 80)),
    seg('HL', '3', '2', '22', '1'), seg('NM1', 'IL', '1', clean(r.member.last_name, 60), clean(r.member.first_name, 35), '', '', '', 'MI', clean(r.member.cin ?? r.member.plan_member_id, 80)),
    ...(r.member.date_of_birth ? [seg('DMG', 'D8', ymd(r.member.date_of_birth))] : []),
    seg('HL', '4', '3', 'EV', '1'),
    // HS: health services review; I: initial request; service type 1 (medical care); level of service U (urgent) only when expedited.
    seg('UM', 'HS', a.type === 'reauthorization' || a.type === 'extension' ? '4' : 'I', '1', '', '', '', '', '', '', a.expedited ? 'U' : ''),
    seg('TRN', '1', trace, `1${clean(r.envelope.senderId, 9).padStart(9, '0')}`),
    ...(a.diagnosis_code ? [seg('HI', `ABK:${String(a.diagnosis_code).replace('.', '')}`)] : []),
    ...(a.start_date ? [seg('DTP', 'AAH', 'RD8', `${ymd(a.start_date)}-${ymd(a.end_date ?? a.start_date)}`)] : []),
    seg('HL', '5', '4', 'SS', '0'),
    seg('SV1', ['HC', code, ...mods.slice(0, 4)].join(':'), '0', 'UN', String(a.units_requested ?? a.units_authorized ?? 1)),
  ];
  body.push(seg('SE', String(body.length + 1), '0001'));
  return [
    `ISA*00*${pad('', 10)}*00*${pad('', 10)}*${pad(r.envelope.senderQualifier, 2)}*${pad(r.envelope.senderId, 15)}*${pad(r.envelope.receiverQualifier, 2)}*${pad(r.envelope.receiverId, 15)}*${date.slice(2)}*${time}*^*00501*${ctl}*1*${r.envelope.usage}*:~`,
    seg('GS', 'HI', r.envelope.senderId, r.envelope.applicationReceiver || r.envelope.receiverId, date, time, String(r.control), 'X', '005010X217'),
    ...body,
    seg('GE', '1', String(r.control)), seg('IEA', '1', ctl),
  ].join('\n');
}

const DECISION: Record<string, { status: string; label: string }> = {
  A1: { status: 'approved', label: 'Certified in total' }, A2: { status: 'partial', label: 'Certified, partial' }, A3: { status: 'denied', label: 'Not certified' },
  A4: { status: 'pended', label: 'Pended' }, A6: { status: 'partial', label: 'Modified' }, CT: { status: 'pended', label: 'Contact payer' }, NA: { status: 'pended', label: 'No action required' },
};

/** Reads a 278 response and updates the authorization it answers (found by the trace number = our authorization number). */
export async function applyAuthorizationResponse(ctx: Ctx, text: string): Promise<{ summary: string; authorizationId: string | null }> {
  const parsed = parseX12(text);
  const set = parsed.sets.find((s) => s.id === '278');
  if (!set) throw badRequest('This file is not a 278 authorization answer.');
  let trace: string | null = null; let decision: string | null = null; let reference: string | null = null; let from: string | null = null; let to: string | null = null; let units: number | null = null; let reason: string | null = null;
  for (const s of set.segments) {
    const e = s.el;
    if (s.id === 'BHT' && !trace) trace = e[3] ?? null;
    if (s.id === 'TRN' && (e[1] === '1' || e[1] === '2')) trace = e[2] ?? trace;
    if (s.id === 'HCR') { decision = e[1] ?? decision; reference = e[2] || reference; reason = e[3] || reason; }
    if (s.id === 'REF' && e[1] === 'BB') reference = e[2] ?? reference;
    if (s.id === 'DTP' && ['472', 'AAH'].includes(e[1] ?? '')) { const [f, t] = String(e[3] ?? '').split('-'); from = f ? `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}` : from; to = t ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : to ?? from; }
    if (s.id === 'HSD' && e[1] === 'VS') units = Number(e[2]) || units;
    if (s.id === 'SV1' && e[4]) units = Number(e[4]) || units;
  }
  if (!trace) throw badRequest('The answer carries no trace number to match it to a request.');
  const [auth] = await query<{ id: string }>(`select id from o_authorization where agency_id = $1 and deleted_at is null and upper(number) = upper($2) limit 1`, [ctx.agency.id, trace]);
  if (!auth) return { summary: `No authorization ${trace} is on file here; kept for a person.`, authorizationId: null };
  const d = DECISION[decision ?? ''] ?? null;
  const today = now().toISOString().slice(0, 10);
  const patch: Record<string, unknown> = {
    ...(d ? { status: d.status } : {}), ...(reference ? { plan_reference: reference } : {}), ...(d && ['approved', 'partial', 'denied'].includes(d.status) ? { decision_on: today } : {}),
    ...(from && d?.status !== 'denied' ? { start_date: from } : {}), ...(to && d?.status !== 'denied' ? { end_date: to } : {}), ...(units && d?.status !== 'denied' ? { units_authorized: units } : {}),
  };
  await updateRecord(ctx, 'authorization', auth.id, patch, { system: true, reason: `From the plan’s 278 answer: ${d?.label ?? decision ?? 'no decision code'}${reason ? ` (reason ${reason})` : ''}` });
  await getRecord(ctx, 'authorization', auth.id, { system: true });
  return { summary: `${trace}: ${d?.label ?? decision ?? 'no decision'}${reference ? `, plan reference ${reference}` : ''}.`, authorizationId: auth.id };
}
