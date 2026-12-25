// Finds a member's Medicare number (MBI) from their name, date of birth and Social Security number (ELIG-146). Precedent: the Medicare ID finder of a clearinghouse
// (Waystar). Off until an administrator turns it on, only where the Medicare connection offers it, and every look-up is in the audit trail. The Social Security number
// goes out with the question and is kept nowhere: not on the check, not in its messages, not in the audit trail.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { cleanMbi, mbiProblem } from '../billing/medicare.js';
import { build270 } from './build270.js';
import { coverageInUseSql } from './in-use.js';
import { belongsTo, identityDifferences } from './match.js';
import { parseResponse, summarize271 } from './parse271.js';
import { eligibilitySettings, mayAsk, nextControlNumber, prepare, transportFor, waitTurn, type ServiceDeps } from './service.js';
import { getTransport, sendWithRetry, type TransportName } from './transports.js';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim();
/** The name under which the clearinghouse answers this question. It takes the general service type only. */
const FINDER = { name: 'MEDICARE NUMBER LOOKUP', id: 'MBILU' };
const OFFERED: TransportName[] = ['stedi', 'simulator'];

/** The Medicare payer whose connection offers the look-up, original Medicare first. Null: nobody can use it. */
export async function finderPayer(ctx: Ctx): Promise<Row | null> {
  const settings = eligibilitySettings(ctx); if (!settings.medicareNumberLookup) return null;
  const payers = await query<Row>(`select * from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' and type like 'medicare%' order by (type = 'medicare_b') desc, name`, [ctx.agency.id]);
  return payers.find((p) => OFFERED.includes(transportFor(p, settings))) ?? null;
}

/** Takes the Social Security number out of a message before anything reads or keeps it. */
export const withoutSsn = (text: string, ssn: string): string => text.replace(new RegExp(`(?<!\\d)${ssn.slice(0, 3)}-?${ssn.slice(3, 5)}-?${ssn.slice(5)}(?!\\d)`, 'g'), 'REMOVED');

export async function findMedicareNumber(ctx: Ctx, input: { member_id: string; ssn: string }, deps: ServiceDeps = {}) {
  const ssn = input.ssn.replace(/\D/g, ''); if (!/^(?!000|666|9)\d{3}(?!00)\d{2}(?!0000)\d{4}$/.test(ssn)) throw fieldError('ssn', 'Enter a valid 9-digit Social Security number.');
  const settings = eligibilitySettings(ctx); if (!settings.medicareNumberLookup) throw conflict('Looking up Medicare numbers is turned off. An administrator can turn it on in Eligibility settings.');
  const payer = await finderPayer(ctx); if (!payer) throw conflict('No Medicare connection at your agency offers this lookup.');
  const seen = await getRecord(ctx, 'member', input.member_id, { audit: false }); const lacks = [!str(seen.first_name) || !str(seen.last_name) ? 'full name' : '', !seen.date_of_birth ? 'date of birth' : ''].filter(Boolean); if (lacks.length) throw badRequest(`Add the member’s ${lacks.join(' and ')} first.`);
  const p = await prepare(ctx, { memberId: input.member_id, payerId: str(payer.id), serviceTypes: ['30'], findsNumber: true }); const transport = p.transport as Exclude<TransportName, 'manual'>;
  await mayAsk(ctx, payer, transport, settings, input.member_id);
  const at = now(); const practice = p.request.usage === 'T' && transport !== 'simulator';
  const check = await createRecord(ctx, 'eligibility_check', { member_id: input.member_id, payer_id: payer.id, service_date: p.serviceDate, service_type: '30', status: 'pending', method: transport, test_check: practice, run_at: at.toISOString(), run_by: ctx.user.id, run_reason: 'medicare_number' }, { system: true });
  const finish = (patch: Row) => updateRecord(ctx, 'eligibility_check', check.id, { ...patch, duration_ms: now().getTime() - at.getTime() }, { system: true });
  const told = (what: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'medicare_number_lookup', object: 'member', recordId: input.member_id, summary: `Looked up the Medicare number with a Social Security number: ${what}`, ip: ctx.ip });
  try {
    const built = build270({ ...p.request, payer: FINDER, subscriber: { ...p.request.subscriber, memberId: null, groupNumber: null, ssn }, dependent: null, serviceTypeCodes: ['30'], controlNumber: await nextControlNumber(ctx.agency.id), referenceId: str(check.number) || check.id.slice(0, 20), at });
    if (transport !== 'simulator') await waitTurn(ctx, payer, settings, deps);
    const sent = await sendWithRetry(getTransport(transport, deps), { x12: built.x12, senderId: p.request.sender.id, receiverId: p.request.receiver.id, endpoint: str(payer.eligibility_endpoint) || null, credentialKey: str(payer.eligibility_credential_key) || null, externalPatientId: input.member_id, at },
      { attempts: 2, baseDelayMs: Number(process.env.ELIGIBILITY_RETRY_MS) || 1_000, maxDelayMs: 8_000, timeoutMs: settings.timeoutSeconds * 1000, sleep: deps.sleep });
    const raw = { request_x12: withoutSsn(built.x12, ssn), attempts: sent.attempts, trace_number: built.traceNumber };
    const none = async (status: string, headline: string, extra: Row = {}) => { const why = withoutSsn(headline, ssn); await finish({ ...raw, status, headline: why, reject_reason: why, ...extra }); await told(why); return { check_id: check.id, found: false as const, message: why, current: str(seen.mbi) || null }; };
    if (!sent.response) return await none(sent.error?.retryable ? 'payer_unavailable' : 'error', sent.error?.userMessage ?? 'The payer did not answer.');
    const x12 = withoutSsn(sent.response.x12, ssn); const answer = { response_x12: x12, transport_reference: sent.response.reference ?? null };
    let parsed: ReturnType<typeof parseResponse>; try { parsed = parseResponse(x12); } catch { return await none('error', 'The payer’s reply could not be read.', answer); }
    if (parsed.kind !== '271') return await none('rejected', 'The payer rejected the request and didn’t search for the member.', { ...answer, parsed });
    const summary = summarize271(parsed); const traces = (parsed.subscriber?.traces ?? []).filter((t) => t.type === '2').map((t) => t.number); const differs = identityDifferences(p.member, null, '', parsed).map((d) => d.key);
    // A number is somebody's identity: the birth date and the last name in the answer must be this member's.
    if (!belongsTo(built.traceNumber, traces, []) || differs.includes('date_of_birth') || differs.includes('last_name')) return await none('unmatched', 'The answer could not be matched to this member.', { response_x12: null });
    const mbi = cleanMbi(parsed.subscriber?.memberId);
    if (mbiProblem(mbi)) return await none(summary.status === 'active' || summary.status === 'inactive' ? 'unknown' : summary.status, summary.rejections[0] ? `${summary.rejections[0].meaning} Compare the name, date of birth and Social Security number with the member’s cards.` : 'Medicare gave no number for this person.', { ...answer, parsed, summary, reject_code: summary.rejections[0]?.code ?? null });
    await finish({ ...raw, ...answer, status: summary.status, active: summary.active, headline: `Medicare number found. ${summary.headline}`, plan_name: summary.planName || null, coverage_start: summary.coverageStart, coverage_end: summary.coverageEnd, medicare: Boolean(summary.medicare), parsed, summary, benefits: parsed.subscriber?.benefits ?? [] });
    await told('found');
    const on = await query<{ n: number }>(`select count(*)::int as n from o_coverage c join o_payer y on y.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and y.type like 'medicare%' and ${coverageInUseSql('c', '$3::date')}`, [ctx.agency.id, input.member_id, settings.today]);
    return { check_id: check.id, found: true as const, mbi, simulated: transport === 'simulator', current: str(seen.mbi) || null, headline: summary.headline, has_medicare_coverage: on[0]!.n > 0, message: 'Medicare number found.' };
  } catch (error) {
    await finish({ status: 'error', headline: 'The lookup could not be completed.', reject_reason: error instanceof HttpError ? withoutSsn(error.message, ssn) : 'Something went wrong while checking.' }).catch(() => undefined);
    throw error;
  }
}

const member = z.uuid('Member is required.').describe('The member.');
defineAction({
  name: 'find_medicare_number', title: 'Find a Medicare number', effect: 'final', permission: ['eligibility.medicare_number', 'eligibility.run'],
  description: 'Asks Medicare, through the clearinghouse, for the Medicare number (MBI) of a member by name, date of birth and Social Security number. The Social Security number is not saved. Works only when an administrator turned it on and the Medicare connection offers it.',
  input: z.object({ member_id: member, ssn: z.string({ error: 'Social Security number is required.' }).trim().min(1, 'Social Security number is required.').max(20).describe('The Social Security number, typed by the person on the card.') }),
  run: (ctx, i) => findMedicareNumber(ctx, i),
});
defineAction({
  name: 'use_medicare_number', title: 'Save a Medicare number that was found', effect: 'change', permission: ['member.edit'],
  description: 'Puts the Medicare number from a lookup on the member, and on their Medicare coverage in force where the number is missing or not valid.',
  input: z.object({ check_id: z.uuid('Lookup is required.').describe('The lookup that found the number.') }),
  run: async (ctx, i) => {
    const check = await getRecord(ctx, 'eligibility_check', i.check_id, { audit: false }); const mbi = cleanMbi((check.summary as { memberId?: string } | null)?.memberId);
    if (check.run_reason !== 'medicare_number' || !check.member_id || mbiProblem(mbi)) throw fieldError('check_id', 'This lookup found no Medicare number.'); if (check.test_check === true) throw fieldError('check_id', 'A test lookup proves nothing about the member.');
    const memberId = String(check.member_id); const reason = `Medicare number from lookup ${String(check.number)}`;
    // Asked before the number is saved on the member: saving it carries it to their coverage by itself (member-ids.ts), and the answer still counts that coverage.
    const waiting = ctx.can('coverage.edit') ? (await query<{ id: string; member_number_text: string | null }>(`select c.id, c.member_number_text from o_coverage c join o_payer y on y.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and y.type = 'medicare_b' and ${coverageInUseSql('c', '$3::date')}`, [ctx.agency.id, memberId, eligibilitySettings(ctx).today])).filter((c) => mbiProblem(c.member_number_text)) : [];
    await updateRecord(ctx, 'member', memberId, { mbi }, { reason });
    for (const c of waiting) if (mbiProblem((await getRecord(ctx, 'coverage', c.id, { audit: false })).member_number_text)) await updateRecord(ctx, 'coverage', c.id, { member_number_text: mbi }, { reason });
    return { member_id: memberId, coverages: waiting.length };
  },
});
