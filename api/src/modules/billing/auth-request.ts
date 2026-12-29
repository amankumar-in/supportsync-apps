// Authorization requests: an X12 278 (005010X217) asks the plan to approve services; its answer certifies,
// modifies (partly approves), pends or denies, with the plan's authorization number, dates and units.
// For ECM, CenCal sends authorizations for the members it assigns in its member file, so most agencies will not send a 278;
// the request is for services the plan expects the provider to ask for. Until a clearinghouse or plan connection is set up,
// the answer comes from a simulator (simulate278). The request and the answer are always stored as they are.
import { resolveCoverage } from './lines.js';
import { count, usDay } from '../../lib/words.js';
import { markPended, markSentElectronically, recordDecision } from '../casework/authorization.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, needs } from '../../lib/errors.js';
import { noSimulator } from '../platform-console/tenant-info.js';
import type { RecordRow } from '../../platform/types.js';
import { envelope } from './claims.js';
import { create, find, get, isoDate, logBilling, rows, today, update, type Row } from './store.js';
import { clean, controlNumber, digits, pad, parseX12, seg, x12Incomplete, ymd } from './x12.js';
import { assertPlanMayKnow } from '../compliance/limits.js';

export interface AuthRequestInput { authorizationId: string; units: number; startDate: string; endDate: string; serviceCode?: string | null; diagnosis?: string | null; note?: string | null }

const ACTION: Record<string, { decision: 'approved' | 'partial' | 'pended' | 'denied' | 'cancelled'; words: string }> = {
  A1: { decision: 'approved', words: 'Certified in total' }, A2: { decision: 'approved', words: 'Certified, partial' }, A3: { decision: 'denied', words: 'Not certified' },
  A4: { decision: 'pended', words: 'Pended' }, A6: { decision: 'partial', words: 'Modified' }, CT: { decision: 'pended', words: 'Contact the plan' }, NA: { decision: 'approved', words: 'No action required' },
};

/** Builds the 278 request: plan (UMO), requester, member, then the service with dates, quantity and diagnosis. */
export function build278(input: { payerName: string; payerId: string; providerName: string; providerNpi: string; member: { lastName: string; firstName: string; memberId: string; dob: string | null; sex: string | null }; diagnosis: string | null; serviceCode: string | null; modifiers: string[]; units: number; startDate: string; endDate: string; trace: string }, options: Awaited<ReturnType<typeof envelope>>): string {
  const isa = controlNumber(options.interchangeControl, 9);
  const gs = String(options.groupControl);
  const st = controlNumber(options.firstSetControl, 9).replace(/^0+(?=\d{4})/, '');
  const body = [
    seg('ST', '278', st, '005010X217'),
    seg('BHT', '0007', '13', clean(input.trace, 50), ymd(options.date), options.time),
    seg('HL', '1', '', '20', '1'), seg('NM1', 'X3', '2', clean(input.payerName, 60), '', '', '', '', 'PI', clean(input.payerId, 80)),
    seg('HL', '2', '1', '21', '1'), seg('NM1', '1P', '2', clean(input.providerName, 60), '', '', '', '', 'XX', digits(input.providerNpi)),
    seg('HL', '3', '2', '22', '1'), seg('NM1', 'IL', '1', clean(input.member.lastName, 60), clean(input.member.firstName, 35), '', '', '', 'MI', clean(input.member.memberId, 80)),
    ...(input.member.dob ? [seg('DMG', 'D8', ymd(input.member.dob), input.member.sex === 'F' || input.member.sex === 'M' ? input.member.sex : 'U')] : []),
    seg('HL', '4', '3', 'EV', '1'),
    seg('UM', 'HS', 'I', '1', '', '', '', '', '', ''),
    ...(input.diagnosis ? [seg('HI', `ABK:${input.diagnosis.replace(/\./g, '').toUpperCase()}`)] : []),
    seg('DTP', 'AAH', 'RD8', `${ymd(input.startDate)}-${ymd(input.endDate)}`),
    seg('HL', '5', '4', 'SS', '0'),
    seg('TRN', '1', clean(input.trace, 50), `1${digits(input.providerNpi).slice(0, 9)}`),
    seg('UM', 'HS', 'I', '1'),
    ...(input.serviceCode ? [seg('SV1', ['HC', input.serviceCode, ...input.modifiers].join(':'), '', 'UN', String(input.units))] : []),
    seg('HSD', 'VS', String(input.units)),
  ];
  body.push(seg('SE', body.length + 1, st));
  const out = [
    ['ISA', '00', pad('', 10), '00', pad('', 10), pad(options.senderQualifier ?? 'ZZ', 2), pad(clean(options.senderId, 15), 15), pad(options.receiverQualifier ?? 'ZZ', 2), pad(clean(options.receiverId, 15), 15), ymd(options.date).slice(2), options.time, '^', '00501', isa, '0', options.usage, ':'].join('*'),
    seg('GS', 'HI', clean(options.applicationSender ?? options.senderId, 15), clean(options.applicationReceiver ?? options.receiverId, 15), ymd(options.date), options.time, gs, 'X', '005010X217'),
    ...body, seg('GE', 1, gs), seg('IEA', 1, isa),
  ];
  return out.map((l) => `${l}~`).join('\n');
}

/**
 * Answers a 278 the way a plan plausibly would. Deterministic so demos and tests are repeatable:
 * no diagnosis → not certified; start more than 30 days ahead → pended; more than 120 units → modified to 120; otherwise certified.
 */
export function simulate278(input: { trace: string; units: number; startDate: string; endDate: string; diagnosis: string | null; today: string }): string {
  const ahead = Math.round((Date.parse(`${input.startDate}T00:00:00Z`) - Date.parse(`${input.today}T00:00:00Z`)) / 86400000);
  const action = !input.diagnosis ? 'A3' : ahead > 30 ? 'A4' : input.units > 120 ? 'A6' : 'A1';
  const approved = action === 'A6' ? 120 : action === 'A1' ? input.units : 0;
  const number = action === 'A1' || action === 'A6' ? `W${digits(input.trace).slice(-7).padStart(7, '0')}` : null;
  const d = ymd(input.today);
  const lines = [
    `ISA*00*          *00*          *ZZ*SIMULATOR      *ZZ*SUPPORTSYNC    *${d.slice(2)}*1200*^*00501*000000001*0*T*:`, `GS*HI*SIMULATOR*SUPPORTSYNC*${d}*1200*1*X*005010X217`, 'ST*278*0001*005010X217', `BHT*0007*11*${input.trace}*${d}*1200`,
    'HL*1**20*1', 'NM1*X3*2*PLAN SIMULATOR*****PI*SIM', 'HL*2*1*21*1', 'NM1*1P*2*PROVIDER*****XX*0000000000', 'HL*3*2*22*1', 'NM1*IL*1*MEMBER*SIMULATED****MI*SIM', 'HL*4*3*EV*0',
    `TRN*2*${input.trace}*9SIMULATOR`, `HCR*${action}${number ? `*${number}` : ''}${action === 'A3' ? '**N' : ''}`,
    ...(number ? [`REF*BB*${number}`] : []), `DTP*472*RD8*${ymd(input.startDate)}-${ymd(input.endDate)}`, ...(approved ? [`HSD*VS*${approved}`] : []),
    ...(action === 'A3' ? ['MSG*No diagnosis was sent with the request.'] : action === 'A4' ? ['MSG*Requests more than 30 days ahead are reviewed closer to the start date.'] : action === 'A6' ? ['MSG*Approved for up to 120 units in this period.'] : []),
  ];
  lines.push(`SE*${lines.length - 1}*0001`, 'GE*1*1', 'IEA*1*000000001');
  return lines.map((l) => `${l}~`).join('\n');
}

export interface Parsed278 { trace: string | null; action: string; decision: string; words: string; planReference: string | null; units: number | null; startDate: string | null; endDate: string | null; message: string | null }

export function parse278(text: string): Parsed278 {
  const set = parseX12(text).sets.find((s) => s.id === '278');
  if (!set) throw badRequest('No authorization answer (278) was found in the reply.');
  const out: Parsed278 = { trace: null, action: '', decision: 'pended', words: '', planReference: null, units: null, startDate: null, endDate: null, message: null };
  for (const s of set.segments) {
    if (s.id === 'TRN' && s.el[1] === '2') out.trace = s.el[2] ?? null;
    if (s.id === 'HCR') { out.action = s.el[1] ?? ''; out.planReference = s.el[2] || out.planReference; }
    if (s.id === 'REF' && s.el[1] === 'BB') out.planReference = s.el[2] ?? out.planReference;
    if (s.id === 'HSD' && s.el[1] === 'VS') out.units = Number(s.el[2] ?? 0) || null;
    if (s.id === 'DTP' && s.el[1] === '472') { const [a, b] = String(s.el[3] ?? '').split('-'); out.startDate = a ? `${a.slice(0, 4)}-${a.slice(4, 6)}-${a.slice(6, 8)}` : null; out.endDate = b ? `${b.slice(0, 4)}-${b.slice(4, 6)}-${b.slice(6, 8)}` : out.startDate; }
    if (s.id === 'MSG') out.message = s.el[1] ?? null;
  }
  const a = ACTION[out.action] ?? { decision: 'pended' as const, words: `Action ${out.action || 'not given'}` };
  out.decision = a.decision; out.words = a.words;
  return out;
}

/** Sends a 278 for an authorization, stores the exchange and updates the authorization with the plan's decision. */
export async function requestAuthorization(ctx: Ctx, input: AuthRequestInput): Promise<{ request: RecordRow; authorization: RecordRow; summary: string }> {
  const auth = await get(ctx, 'authorization', input.authorizationId);
  if (['approved', 'partial'].includes(String(auth.status)) && !auth.end_date) throw badRequest('This authorization is already approved. Start a renewal or a new authorization for more units.');
  if (!(input.units > 0)) throw badRequest('Enter the number of units to request.');
  if (input.endDate < input.startDate) throw badRequest('The end date is before the start date.');
  const payer = await find(ctx, 'payer', auth.payer_id);
  if (!payer) throw badRequest('Choose the plan on the authorization first.');
  const member = await get(ctx, 'member', String(auth.member_id)); await assertPlanMayKnow(ctx, String(auth.member_id), String(auth.payer_id), { from: input.startDate, to: input.endDate });
  const coverage = await resolveCoverage(ctx, String(auth.member_id), input.startDate, String(auth.payer_id)); if (!coverage) throw needs(`The member has no coverage with ${String(payer.name)} on ${input.startDate}. Check the coverage first.`, { to: `/o/member/${auth.member_id}?tab=eligibility`, label: 'Open the member’s coverage', may: 'eligibility_check.view' });
  const provider = (await rows(ctx, 'billing_provider', 'true', [], 'order by coalesce(t.is_default, false) desc, t.created_at asc limit 1'))[0] ?? null;
  if (!provider?.npi) throw badRequest('Enter the billing provider’s NPI in Billing setup before sending an authorization request.');
  const diagnosis = input.diagnosis ?? (auth.diagnosis_code as string) ?? null;
  const serviceCode = input.serviceCode ?? (auth.service_code as string) ?? null;
  const modifiers = String(auth.modifiers ?? '').toUpperCase().split(/[\s,]+/).filter((m) => /^[A-Z0-9]{2}$/.test(m));
  const trace = `${String(auth.number ?? 'AUTH').replace(/\W/g, '')}${Date.now() % 100000}`;
  const env = await envelope(ctx, payer, { name: String(provider.legal_name ?? ''), npi: String(provider.npi), taxId: null } as never, provider, trace, 1);
  const request = build278({
    payerName: String(payer.name), payerId: String(payer.payer_id ?? ''), providerName: String(provider.legal_name ?? ''), providerNpi: String(provider.npi),
    member: { lastName: String(member.last_name ?? ''), firstName: String(member.first_name ?? ''), memberId: String(coverage.member_number_text ?? member.cin ?? ''), dob: isoDate(member.date_of_birth), sex: (member.sex_at_birth as string) ?? null },
    diagnosis, serviceCode, modifiers, units: input.units, startDate: input.startDate, endDate: input.endDate, trace,
  }, env);
  const submitted = () => markSentElectronically(ctx, String(auth.id), { units: input.units, diagnosis: auth.diagnosis_code ? null : diagnosis });
  // The payer's trading partner connection carries the request (docs/research/edi-direct-connections.md). A real-time
  // connection answers at once; a file connection's answer arrives later in the payer's folder (see applyAnswer278).
  // With no connection set up, a simulator answers and says so.
  const { partnerFor, readiness, sendFile } = await import('../edi/adapter.js');
  const partner = await partnerFor(ctx, String(payer.id), '278');
  const requestType = auth.status === 'approved' ? 'Renewal' : 'Initial'; const connected = Boolean(partner && !readiness(partner, '278').length);
  if (!connected) { const why = noSimulator(ctx.agency, String(payer.name), 'authorization requests'); if (why) throw conflict(why); }
  if (partner && connected) {
    // A real request leaves only by a route that was approved for it (ELIG-189).
    if (partner.envelope.usage === 'P') await (await import('./route-register.js')).requireRoute(ctx, String(payer.id), 'authorization', ['direct_edi', 'clearinghouse']);
    const sent = await sendFile(ctx, String(payer.id), '278', { name: `278_${trace}.x12`, text: request });
    // Submitted only once it has left: a failed send leaves the authorization as it was.
    if (!sent.ok) throw badRequest(sent.message); await submitted();
    const replyText = (sent.response as { payload?: string } | undefined)?.payload ?? null;
    const record = await create(ctx, 'authorization_request', {
      authorization_id: auth.id, member_id: auth.member_id, payer_id: auth.payer_id, source: sent.route, sent_at: now().toISOString(), request_type: requestType,
      decision: 'pended', units_requested: input.units, start_date: input.startDate, end_date: input.endDate, summary: sent.message.slice(0, 1000), request_x12: request,
    });
    if (replyText && replyText.includes('ST*278')) return applyAnswer278(ctx, replyText, { note: input.note ?? null });
    return { request: record, authorization: await get(ctx, 'authorization', String(auth.id)), summary: `Sent to ${String(payer.name)} (${sent.route}). The plan’s answer is read when it arrives.` };
  }
  await submitted(); const response = simulate278({ trace, units: input.units, startDate: input.startDate, endDate: input.endDate, diagnosis, today: today(ctx) });
  await create(ctx, 'authorization_request', {
    authorization_id: auth.id, member_id: auth.member_id, payer_id: auth.payer_id, source: 'simulator', sent_at: now().toISOString(), request_type: requestType,
    decision: 'pended', units_requested: input.units, start_date: input.startDate, end_date: input.endDate, summary: 'Simulated: no connection is set up for this payer.', request_x12: request,
  });
  return applyAnswer278(ctx, response, { note: input.note ?? null });
}

/** Applies a plan's 278 answer to the request it answers (found by the trace number) and to its authorization. */
export async function applyAnswer278(ctx: Ctx, response: string, options: { note?: string | null } = {}): Promise<{ request: RecordRow; authorization: RecordRow; summary: string }> {
  const cut = x12Incomplete(response); if (cut) throw badRequest(cut);
  const answer = parse278(response);
  if (!answer.trace) throw badRequest('The response has no trace number, so it can\'t be matched to a request.');
  // What was sent is kept encrypted, so the database cannot look inside it.
  const found = (await rows(ctx, 'authorization_request', `t.request_x12 is not null`, [], 'order by t.sent_at desc')).find((r) => String(r.request_x12).includes(`BHT*0007*13*${answer.trace}*`));
  if (!found) throw badRequest(`No request with trace number ${answer.trace} was sent from SupportSync.`);
  const auth = await get(ctx, 'authorization', String(found.authorization_id));
  const summary = `${answer.words}${answer.planReference ? `: authorization ${answer.planReference}` : ''}${answer.units ? `, ${count(answer.units, 'unit')}` : ''}${answer.startDate ? ` from ${usDay(answer.startDate)} to ${usDay(answer.endDate ?? answer.startDate)}` : ''}.${answer.message ? ` ${answer.message}` : ''}`;
  const start = answer.startDate ?? isoDate(found.start_date); const end = answer.endDate ?? isoDate(found.end_date); const waiting = ['submitted', 'pended'].includes(String(auth.status)); const yes = answer.decision === 'approved' || answer.decision === 'partial'; const words = answer.message ?? answer.words;
  // The decision has one owner (casework/authorization.ts). What it cannot take from this answer, a person records from the plan's notice.
  const open = !waiting ? ' The authorization already has a decision, so it was not changed.' : yes && !answer.planReference ? ' The answer has no authorization number, so record the decision from the plan’s notice.' : yes && (!start || !end) ? ' The response has no approved period. Record the decision from the plan’s notice.' : '';
  const record = await update(ctx, 'authorization_request', String(found.id), {
    decision: answer.decision, action_code: answer.action, plan_reference: answer.planReference, units_approved: answer.units, start_date: start, end_date: end, summary: `${summary}${open}`.slice(0, 1000), response_x12: response,
  });
  if (answer.decision === 'pended' && waiting) await markPended(ctx, String(auth.id), answer.words);
  else if (!open && answer.decision !== 'pended') await recordDecision(ctx, String(auth.id), { decision: answer.decision as 'approved' | 'partial' | 'denied', planReference: answer.planReference, startDate: start, endDate: end, unitsAuthorized: answer.units ?? null, reason: answer.decision === 'approved' ? null : words.slice(0, 250), evidenceSource: 'electronic' });
  if (options.note) await update(ctx, 'authorization', String(auth.id), { notes: [auth.notes, options.note].filter(Boolean).join('\n').slice(0, 4000) });
  const saved = await get(ctx, 'authorization', String(auth.id));
  await logBilling(ctx, `Authorization request (278) for ${auth.number ?? 'authorization'}: ${summary}${open}`, 'authorization', String(auth.id));
  return { request: record, authorization: saved, summary: `${summary}${open}` };
}
