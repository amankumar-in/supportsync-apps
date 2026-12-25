// Claim status inquiry: an X12 276 (005010X212) asks the payer where a claim stands; the 277 answers with a
// status category (received, accepted, pending, paid, denied, not found) and, once paid, the amount and check number.
// It goes over the payer's own connection (edi/adapter.ts). An agency with fictional records gets its answer from a simulator
// that replies from what the payer would plausibly know (see simulate277). The request and the answer are always stored as they are.
import { payerDaysSql } from './payer-rules.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { beforeLeaving } from '../platform-console/outside.js';
import { sendGate } from '../platform-console/send-gate.js';
import { noSimulator } from '../platform-console/tenant-info.js';
import type { RecordRow } from '../../platform/types.js';
import { buildClaimDoc, envelope, fileUsage } from './claims.js';
import { separated, type ClaimDoc, type InterchangeOptions } from './edi837.js';
import { typeOfBill } from './facility.js';
import { parse277CA, type Ack277Claim } from './edi-acks.js';
import { requireRoute } from './route-register.js';
import { openWorkItem, settleFollowUp } from './posting.js';
import { CLAIM_STATUS, CLAIM_STATUS_CATEGORY } from './reference.js';
import { billingSettings, create, find, get, logBilling, n, rows, today, update, type Row } from './store.js';
import { amount, clean, controlNumber, digits, pad, seg, ymd } from './x12.js';

const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];

/** Builds one 276 asking about each claim (one subscriber loop per claim). */
export function build276(items: Array<{ doc: ClaimDoc; payerClaimNumber: string | null }>, options: InterchangeOptions): { text: string; setControl: string } {
  const isa = controlNumber(options.interchangeControl, 9);
  const gs = String(options.groupControl);
  const setControl = controlNumber(options.firstSetControl, 9).replace(/^0+(?=\d{4})/, '');
  const body: string[] = [];
  body.push(seg('ST', '276', setControl, '005010X212'));
  body.push(seg('BHT', '0010', '13', clean(options.batchReference, 30), ymd(options.date), options.time));
  let hl = 0;
  const first = items[0]!.doc;
  body.push(seg('HL', ++hl, '', '20', '1'));
  body.push(seg('NM1', 'PR', '2', clean(first.payer.name, 60), '', '', '', '', 'PI', clean(first.payer.payerId, 80)));
  const receiver = hl;
  body.push(seg('HL', ++hl, receiver, '21', '1'));
  body.push(seg('NM1', '41', '2', clean(options.submitterName, 60), '', '', '', '', '46', clean(options.submitterId, 80)));
  const submitter = hl;
  body.push(seg('HL', ++hl, submitter, '19', '1'));
  const own = first.billingProvider.person; body.push(own ? seg('NM1', '1P', '1', clean(own.lastName, 60), clean(own.firstName, 35), '', '', '', 'XX', digits(first.billingProvider.npi)) : seg('NM1', '1P', '2', clean(first.billingProvider.name, 60), '', '', '', '', 'XX', digits(first.billingProvider.npi)));
  const provider = hl;
  for (const { doc, payerClaimNumber } of items) {
    body.push(seg('HL', ++hl, provider, '22', '0'));
    if (doc.subscriber.dob) body.push(seg('DMG', 'D8', ymd(doc.subscriber.dob), doc.subscriber.sex === 'F' || doc.subscriber.sex === 'M' ? doc.subscriber.sex : 'U'));
    body.push(seg('NM1', 'IL', '1', clean(doc.subscriber.lastName, 60), clean(doc.subscriber.firstName, 35), '', '', '', 'MI', clean(doc.subscriber.memberId, 80)));
    body.push(seg('TRN', '1', clean(doc.claimNumber, 50)));
    if (payerClaimNumber) body.push(seg('REF', '1K', clean(payerClaimNumber, 50)));
    if (doc.facility) body.push(seg('REF', 'BLT', typeOfBill(doc).slice(1)));
    body.push(seg('REF', 'EJ', clean(doc.claimNumber, 50)));
    body.push(seg('AMT', 'T3', amount(doc.totalCharge)));
    body.push(seg('DTP', '472', 'RD8', `${ymd(doc.serviceFrom)}-${ymd(doc.serviceTo || doc.serviceFrom)}`));
  }
  body.push(seg('SE', body.length + 1, setControl));
  const out = [
    ['ISA', '00', pad('', 10), '00', pad('', 10), pad(options.senderQualifier ?? 'ZZ', 2), pad(clean(options.senderId, 15), 15), pad(options.receiverQualifier ?? 'ZZ', 2), pad(clean(options.receiverId, 15), 15), ymd(options.date).slice(2), options.time, '^', '00501', isa, '0', options.usage, ':'].join('*'),
    seg('GS', 'HR', clean(options.applicationSender ?? options.senderId, 15), clean(options.applicationReceiver ?? options.receiverId, 15), ymd(options.date), options.time, gs, 'X', '005010X212'),
    ...body, seg('GE', 1, gs), seg('IEA', 1, isa),
  ];
  return { text: separated(out.map((l) => `${l}~`).join('\n'), options.delimiters), setControl };
}

export interface SimulatedClaim { claimNumber: string; status: string; payerClaimNumber: string | null; submittedAt: string | null; adjudicatedAt: string | null; paidOn: string | null; totalCharge: number; totalPaid: number; denied: boolean; today: string; noResponseDays: number }

/**
 * Answers a 276 the way a payer plausibly would, from what the claim's own history says the payer has seen.
 * A claim sent long ago that the payer never acknowledged comes back "not found", which is what lost claims look like.
 */
export function simulate277(request: string, claims: SimulatedClaim[]): string {
  const dateNow = ymd(claims[0]?.today ?? dayIn(DEFAULT_ZONE));
  const lines: string[] = [
    'ISA*00*          *00*          *ZZ*SIMULATOR      *ZZ*SUPPORTSYNC    *' + dateNow.slice(2) + '*1200*^*00501*000000001*0*T*:',
    `GS*HN*SIMULATOR*SUPPORTSYNC*${dateNow}*1200*1*X*005010X212`, 'ST*277*0001*005010X212', `BHT*0010*08*SIM${dateNow}*${dateNow}*1200*DG`,
    'HL*1**20*1', 'NM1*PR*2*PAYER SIMULATOR*****PI*SIM', 'HL*2*1*21*1', 'NM1*41*2*SUBMITTER*****46*SUPPORTSYNC', 'HL*3*2*19*1', 'NM1*1P*2*BILLING PROVIDER*****XX*0000000000',
  ];
  let hl = 3;
  for (const c of claims) {
    const age = c.submittedAt ? Math.round((Date.parse(`${c.today}T00:00:00Z`) - Date.parse(c.submittedAt)) / 86400000) : 0;
    let stc: string;
    if (!c.submittedAt) stc = `STC*A4:35*${dateNow}**${amount(c.totalCharge)}`;
    else if (c.status === 'rejected') stc = `STC*A3:21*${dateNow}**${amount(c.totalCharge)}`;
    else if (c.adjudicatedAt && c.denied && !c.totalPaid) stc = `STC*F2:85*${ymd(c.adjudicatedAt.slice(0, 10))}**${amount(c.totalCharge)}*0*${ymd(c.adjudicatedAt.slice(0, 10))}`;
    else if (c.adjudicatedAt) stc = `STC*F1:65*${ymd(c.adjudicatedAt.slice(0, 10))}**${amount(c.totalCharge)}*${amount(c.totalPaid)}*${ymd(c.adjudicatedAt.slice(0, 10))}**${ymd(c.paidOn ?? c.adjudicatedAt.slice(0, 10))}*SIMEFT${digits(c.claimNumber)}`;
    else if (!c.payerClaimNumber && age > c.noResponseDays) stc = `STC*A4:35*${dateNow}**${amount(c.totalCharge)}`;
    else if (c.payerClaimNumber || c.status === 'accepted') stc = `STC*P1:20*${dateNow}**${amount(c.totalCharge)}`;
    else stc = `STC*A1:19:PR*${dateNow}**${amount(c.totalCharge)}`;
    lines.push(`HL*${++hl}*3*22*0`, 'NM1*IL*1*MEMBER*SIMULATED****MI*SIM', `TRN*2*${c.claimNumber}`, stc);
    if (c.payerClaimNumber) lines.push(`REF*1K*${c.payerClaimNumber}`);
    lines.push(`REF*EJ*${c.claimNumber}`);
  }
  lines.push(`SE*${lines.length - 1}*0001`, 'GE*1*1', 'IEA*1*000000001');
  void request;
  return lines.map((l) => `${l}~`).join('\n');
}

/** What a 277 status means for the person working the claim, in plain words. */
export function statusSummary(c: Ack277Claim): { category: string; status: string; text: string; tone: 'ok' | 'waiting' | 'paid' | 'denied' | 'problem' } {
  const s = c.statuses[0];
  if (!s) return { category: '', status: '', text: 'The payer answered without a status.', tone: 'problem' };
  const category = s.category; const status = s.status;
  const words = (CLAIM_STATUS_CATEGORY[category] ?? category).replace(/^[^-]+-/, '').trim();
  // The code list's wording, without its usage notes for EDI programmers.
  const detail = (CLAIM_STATUS[status] ?? '').replace(/\s*Usage:.*$/s, '').replace(/\.$/, '');
  if (category === 'F1' || category === 'F3') return { category, status, tone: 'paid', text: `Paid${c.paid !== null && c.paid !== undefined ? ` $${n(c.paid).toFixed(2)}` : ''}${c.adjudicatedOn ? ` on ${c.adjudicatedOn}` : ''}${c.checkNumber ? `, check or EFT ${c.checkNumber}` : ''}. Post the remittance when it arrives.` };
  if (category === 'F2') return { category, status, tone: 'denied', text: `Denied${c.adjudicatedOn ? ` on ${c.adjudicatedOn}` : ''}${detail ? `: ${detail}` : ''}. The remittance will give the reason codes.` };
  if (category.startsWith('F')) return { category, status, tone: 'ok', text: `Finalized: ${detail}` };
  if (category === 'A4') return { category, status, tone: 'problem', text: 'The payer cannot find this claim. Check that it was sent to the right payer, then send it again as a new claim (not a replacement).' };
  if (category === 'A3' || category === 'A6' || category === 'A7' || category === 'A8') return { category, status, tone: 'problem', text: `Returned as unprocessable${detail ? `: ${detail}` : ''}. Correct the claim and send it again.` };
  if (category.startsWith('P')) return { category, status, tone: 'waiting', text: `Pending: the payer is processing the claim${detail && !/accepted for processing/i.test(detail) ? ` (${detail.toLowerCase()})` : ''}.` };
  if (category === 'A1') return { category, status, tone: 'waiting', text: 'The payer has received the claim but has not yet accepted it into processing.' };
  if (category === 'A2') return { category, status, tone: 'waiting', text: 'Accepted for processing. The payer has not decided it yet.' };
  return { category, status, tone: 'waiting', text: `${words.replace(/\.$/, '')}${detail ? `: ${detail}` : ''}.` };
}

interface Asked { claimId: string; claimNumber: string; inquiry: RecordRow; summary: string; tone: string }
const WAITING = 'Asked. The payer has not answered yet.';

/** Keeps one answer: on its request when that still waits, else as a new line, and does what it asks for. A practice answer from a test connection changes nothing on the claim. */
async function keepAnswer(ctx: Ctx, c: Row, a: Ack277Claim | undefined, from: { source: string; request?: string; response: string; test?: boolean; inquiryId?: string }): Promise<Asked> {
  const s = a ? statusSummary(a) : { category: '', status: '', text: 'The payer’s answer did not mention this claim.', tone: 'problem' as const };
  const patch = { category: s.category || null, status_code: s.status || null, summary: `${from.test ? 'Test connection. ' : ''}${s.text}`.slice(0, 500), tone: s.tone, answered_at: now().toISOString(),
    payer_claim_number: a?.payerClaimNumber ?? null, paid: a?.paid ?? null, adjudicated_on: a?.adjudicatedOn ?? null, check_date: a?.checkDate ?? null, check_number: a?.checkNumber ?? null, response_x12: from.response };
  const inquiry = from.inquiryId ? await update(ctx, 'claim_status_inquiry', from.inquiryId, patch) : await create(ctx, 'claim_status_inquiry', { claim_id: c.id, source: from.source, sent_at: now().toISOString(), request_x12: from.request ?? null, ...patch });
  const out = { claimId: String(c.id), claimNumber: String(c.number), inquiry, summary: String(patch.summary), tone: s.tone };
  if (from.test) return out;
  await update(ctx, 'claim', String(c.id), { last_status: s.text.slice(0, 250), last_status_at: now().toISOString(), last_status_source: '277', ...(a?.payerClaimNumber && !c.payer_claim_number ? { payer_claim_number: a.payerClaimNumber } : {}) });
  if (s.tone === 'problem') {
    const contract = await find(ctx, 'payer_contract', c.contract_id);
    await openWorkItem(ctx, { type: 'no_response', claim: c, lineId: null, remittanceLineId: null, codes: `${s.category}:${s.status}`, text: s.text, rootCause: 'other', suggestion: s.text, amount: n(c.balance) || n(c.total_charge), receivedOn: today(ctx), deadlineDays: n(contract?.correction_days) || null });
  }
  // The latest answer counts: a claim rejected earlier that the payer now has in processing is accepted.
  else if (c.status === 'rejected' && /^(A2|P|F)/.test(s.category)) { await update(ctx, 'claim', String(c.id), { status: 'accepted', rejected_content: null }, `The payer answered: ${s.text}`); await settleFollowUp(ctx, c, null, `The payer answered: ${s.text}`, ['rejection', 'no_response']); }
  // The payer has the claim after all: what was opened because it gave no answer is done.
  else await settleFollowUp(ctx, c, null, `The payer answered: ${s.text}`, ['no_response']);
  await logBilling(ctx, `Claim status answer (277) for ${c.number}: ${s.text}`, 'claim', String(c.id));
  return out;
}

/** The payer's answer to claim status requests, when it comes back as a file. An answer about a claim nobody has on record is named and changes nothing. */
export async function apply277Answer(ctx: Ctx, text: string): Promise<{ results: Row[]; exceptions: string[] }> {
  const results: Row[] = []; const exceptions: string[] = []; const test = text.replace(/^\uFEFF/, '').trim().split(text.trim()[3]!)[15]?.trim() === 'T';
  for (const answer of parse277CA(text)) for (const a of answer.claims) {
    const claim = (await rows(ctx, 'claim', 't.number = $2', [a.claimNumber], 'limit 1'))[0];
    if (!claim) { exceptions.push(`Claim number ${a.claimNumber || '(none)'} on this file does not match a claim on record. Nothing was changed for it.`); continue; }
    const open = (await rows(ctx, 'claim_status_inquiry', `t.claim_id = $2 and t.answered_at is null and t.source <> 'simulator'`, [claim.id], 'order by t.sent_at desc limit 1'))[0];
    const kept = await keepAnswer(ctx, claim, a, { source: 'connection', response: text, test, inquiryId: open?.id as string | undefined });
    results.push({ claimId: claim.id, claimNumber: claim.number, accepted: kept.tone !== 'problem', payerClaimNumber: a.payerClaimNumber, message: kept.summary });
  }
  return { results, exceptions };
}

/**
 * Asks the payer for the status of one or more sent claims to the same payer, keeps each answer, and acts on what it says. A real-time connection (CAQH CORE, a clearinghouse) answers at once, one claim per request;
 * a connection with a folder answers with a file later. An agency with fictional records asks the simulator. Without a connection nothing is sent and nothing is made up.
 */
export async function inquireStatus(ctx: Ctx, claimIds: string[]): Promise<{ results: Asked[] }> {
  if (!claimIds.length) throw badRequest('Choose at least one claim.');
  const claims: Row[] = [];
  for (const id of [...new Set(claimIds)]) claims.push(await get(ctx, 'claim', id));
  const unsent = claims.filter((c) => !SENT.includes(String(c.status)) && c.status !== 'rejected');
  if (unsent.length) throw badRequest(`Claim ${unsent[0]!.number} has not been sent, so the payer has nothing to report on it.`);
  if (new Set(claims.map((c) => c.payer_id)).size > 1) throw badRequest('Check one payer at a time. These claims went to different payers.');
  // One question names one billing provider, so claims of several providers are asked in turn.
  const billers = [...new Set(claims.map((c) => (c.billing_provider_id as string | null) ?? ''))];
  if (billers.length > 1) { const got = []; for (const b of billers) got.push(...(await inquireStatus(ctx, claims.filter((c) => (c.billing_provider_id ?? '') === b).map((c) => String(c.id)))).results); return { results: got }; }
  const payer = (await find(ctx, 'payer', claims[0]!.payer_id))!; const payerId = String(payer.id);
  const gate = await sendGate(ctx.agency, { what: 'claims', payerId });
  if (gate.go === 'stop') throw conflict(`${gate.message ?? 'Nothing was sent.'} Ask by phone or on the payer’s portal, and record the answer on the claim.`);
  if (gate.go === 'simulate') { const why = noSimulator(ctx.agency, String(payer.name), 'claim status'); if (why) throw conflict(why); }
  const { partnerFor, readiness, sendFile } = await import('../edi/adapter.js'); const partner = gate.go === 'real' ? await partnerFor(ctx, payerId, '276') : null; const usage = await fileUsage(ctx, payer, '276');
  if (gate.go === 'real') {
    if (!partner || partner.route === 'manual') throw conflict(noSimulator(ctx.agency, String(payer.name), 'claim status')!);
    const gaps = readiness(partner, '276'); if (gaps.length) throw conflict(`The connection with ${payer.name} is not ready for claim status requests. Missing: ${gaps.join('; ')}. Nothing was sent.`);
    if (usage === 'P') await requireRoute(ctx, payerId, 'claims_out', ['direct_edi', 'clearinghouse']);
  }
  const docs: ClaimDoc[] = [];
  for (const c of claims) docs.push(await buildClaimDoc(ctx, c));
  // Each Medicare contractor answers for its own claims.
  if (new Set(docs.map((d) => d.mac?.id ?? '')).size > 1) { const out: Asked[] = []; for (const id of new Set(docs.map((d) => d.mac?.id ?? ''))) out.push(...(await inquireStatus(ctx, claims.filter((_, i) => (docs[i]!.mac?.id ?? '') === id).map((c) => String(c.id)))).results); return { results: out }; }
  const receiverId = docs[0]!.mac?.receiverId ?? null;
  const provider = claims[0]!.billing_provider_id; if (claims.some((c) => c.billing_provider_id !== provider)) { const out: Asked[] = []; for (const id of new Set(claims.map((c) => c.billing_provider_id))) out.push(...(await inquireStatus(ctx, claims.filter((c) => c.billing_provider_id === id).map((c) => String(c.id)))).results); return { results: out }; }
  const providerRow = await find(ctx, 'billing_provider', provider);
  const request = async (from: number, to: number) => build276(claims.slice(from, to).map((c, i) => ({ doc: docs[from + i]!, payerClaimNumber: (c.payer_claim_number as string) ?? null })), await envelope(ctx, payer, docs[from]!.billingProvider, providerRow, `STATUS-${to - from}`, 1, '276', usage, docs[0]!.mac)).text;
  const results: Asked[] = [];
  if (!partner) {
    const text = await request(0, claims.length); const response = simulate277(text, await simulated(ctx, claims)); const answer = parse277CA(response)[0]!;
    for (const c of claims) results.push(await keepAnswer(ctx, c, answer.claims.find((x) => x.claimNumber === c.number), { source: 'simulator', request: text, response }));
    return { results };
  }
  const test = usage === 'T';
  if (['core', 'stedi'].includes(partner.route)) {
    for (const [i, c] of claims.entries()) {
      const text = await request(i, i + 1); let response = ''; let problem: string | null = null;
      if (partner.route === 'stedi') { const r = await stediClaimStatus(ctx.agency.id, text); response = r.x12; problem = r.problem; }
      else { const r = await sendFile(ctx, payerId, '276', { name: `276_${c.number}.x12`, text, receiverId }); response = String((r.response as { payload?: string } | undefined)?.payload ?? ''); problem = r.ok ? null : r.message; }
      const answer = !problem && parseX12Set(response) === '277' ? parse277CA(response)[0] : null;
      if (!answer) { const why = problem ?? (parseX12Set(response) === '999' ? 'The payer could not read the request. Nothing is known about the claim yet.' : 'The payer’s answer could not be read.'); if (results.length) return { results }; throw conflict(why); }
      // The payer may send several claims that fit; the one with our number counts.
      results.push(await keepAnswer(ctx, c, answer.claims.find((x) => x.claimNumber === c.number) ?? (answer.claims.length === 1 && !answer.claims[0]!.claimNumber ? answer.claims[0] : undefined), { source: 'connection', request: text, response, test }));
    }
    return { results };
  }
  const text = await request(0, claims.length); const sent = await sendFile(ctx, payerId, '276', { name: `276_${today(ctx).replace(/-/g, '')}_${String(claims[0]!.number)}_${claims.length}_${now().getTime()}.x12`, text, receiverId }); if (!sent.ok) throw conflict(sent.message);
  for (const c of claims) {
    const summary = `${test ? 'Test connection. ' : ''}${WAITING}`; const inquiry = await create(ctx, 'claim_status_inquiry', { claim_id: c.id, source: 'connection', sent_at: now().toISOString(), summary, tone: 'waiting', request_x12: text });
    await logBilling(ctx, `Claim status request (276) sent for ${c.number}`, 'claim', String(c.id)); results.push({ claimId: String(c.id), claimNumber: String(c.number), inquiry, summary, tone: 'waiting' });
  }
  return { results };
}
const parseX12Set = (text: string): string | null => /(?:^|[~\n])\s*ST.(\d{3})/.exec(text)?.[1] ?? null;
/** What the simulator may know: what the claim's own history says the payer has seen. */
async function simulated(ctx: Ctx, claims: Row[]): Promise<SimulatedClaim[]> {
  const settings = billingSettings(ctx); const day = today(ctx); const out: SimulatedClaim[] = [];
  for (const c of claims) {
    const denied = (await rows(ctx, 'service_line', `t.claim_id = $2 and t.status = 'denied'`, [c.id], 'limit 1')).length > 0;
    out.push({ claimNumber: String(c.number), status: String(c.status), payerClaimNumber: (c.payer_claim_number as string) ?? null, submittedAt: c.submitted_at ? new Date(c.submitted_at as string).toISOString() : null, adjudicatedAt: c.adjudicated_at ? new Date(c.adjudicated_at as string).toISOString() : null, paidOn: (c.paid_on as string) ?? null, totalCharge: n(c.total_charge), totalPaid: n(c.total_paid), denied, today: day, noResponseDays: settings.noResponseDays });
  }
  return out;
}
/** The clearinghouse's real-time claim status, in X12 both ways. It answers with a 277, or with a 999 when it could not read the request. */
export const STEDI_STATUS_URL = 'https://healthcare.us.stedi.com/2024-04-01/change/medicalnetwork/claimstatus/v2/raw-x12';
export async function stediClaimStatus(agencyId: string, x12: string, apiKey: string | undefined = process.env.STEDI_API_KEY, fetchImpl: typeof fetch = fetch): Promise<{ x12: string; problem: string | null }> {
  if (!apiKey) return { x12: '', problem: 'The Stedi connection is not set up on this server. Nothing was sent.' };
  await beforeLeaving(agencyId, 'claims');
  try {
    const response = await fetchImpl(STEDI_STATUS_URL, { method: 'POST', headers: { Authorization: apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ x12 }), signal: AbortSignal.timeout(60_000) });
    const body = await response.json().catch(() => null) as { x12?: string; message?: string; errorResponse?: { description?: string } } | null;
    if (!response.ok || body?.errorResponse) return { x12: '', problem: `The clearinghouse could not get the status: ${body?.errorResponse?.description ?? body?.message ?? `error ${response.status}`}.` };
    return { x12: body?.x12 ?? '', problem: body?.x12 ? null : 'The clearinghouse answered without a status.' };
  } catch { return { x12: '', problem: 'The clearinghouse could not be reached. Try again.' }; }
}

/** Asks about every sent claim with no answer after the agency's follow-up days, one payer at a time. */
export async function inquireNoResponse(ctx: Ctx): Promise<{ asked: number; results: Awaited<ReturnType<typeof inquireStatus>>['results'] }> {
  const settings = billingSettings(ctx);
  const waiting = await rows(ctx, 'claim', `t.status in ('submitted', 'accepted') and t.submitted_at < $2::timestamptz - make_interval(days => ${payerDaysSql('no_response', 't.payer_id', 'agency_day($1, $2::timestamptz)', '$3')})`, [now().toISOString(), settings.noResponseDays], 'order by t.submitted_at asc limit 500');
  const byPayer = new Map<string, string[]>();
  for (const c of waiting) { const list = byPayer.get(c.payer_id) ?? []; list.push(c.id); byPayer.set(c.payer_id, list); }
  const results: Awaited<ReturnType<typeof inquireStatus>>['results'] = [];
  for (const ids of byPayer.values()) for (let i = 0; i < ids.length; i += 50) results.push(...(await inquireStatus(ctx, ids.slice(i, i + 50))).results);
  return { asked: waiting.length, results };
}

/** How long after an answer the same claim is asked about again. */
const ASK_AGAIN_DAYS = 7;
/**
 * The agency's switch: claims still without a decision after its number of days are asked about by themselves, then once a week. A payer that cannot be asked
 * (no connection, a claim that cannot be put in a request) does not stop the others; the count says how many were left out.
 */
export async function runStatusChecks(ctx: Ctx): Promise<{ asked: number; leftOut: number }> {
  const after = billingSettings(ctx).statusCheckAfterDays; if (!after) return { asked: 0, leftOut: 0 };
  const ago = (days: number) => new Date(now().getTime() - days * 86400000).toISOString();
  const waiting = await rows(ctx, 'claim', `t.status in ('submitted', 'accepted') and t.submitted_at < $2::timestamptz and not exists (select 1 from o_claim_status_inquiry i where i.claim_id = t.id and i.deleted_at is null and i.sent_at > $3::timestamptz)`, [ago(after), ago(ASK_AGAIN_DAYS)], 'order by t.submitted_at asc limit 500');
  const byPayer = new Map<string, string[]>(); for (const c of waiting) byPayer.set(String(c.payer_id), [...(byPayer.get(String(c.payer_id)) ?? []), String(c.id)]);
  let asked = 0; let leftOut = 0;
  for (const ids of byPayer.values()) for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    try { asked += (await inquireStatus(ctx, part)).results.length; } catch (e) { if (!(e instanceof HttpError)) throw e; leftOut += part.length; }
  }
  return { asked, leftOut };
}
