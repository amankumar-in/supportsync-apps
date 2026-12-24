// What a member or helper agreed to by text and email: for one number or address, on what basis, for which topics, with the proof. It is a ledger: an entry is ended, never edited, so
// anybody can see what was agreed on any day. "OK to text" on the member is the short answer; this is the reason behind it, and both change together.
import { query, transaction } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { addressOf, loadPerson, normalizeAddress, type Person } from './people.js';
import { restsOnNumber, TOPIC_KEYS, TOPICS, type AgreementFacts, type Topic } from './rules.js';

export interface AgreementRow {
  id: string; channel: 'sms' | 'email'; address: string; basis: 'number_given' | 'written'; topics: Topic[]; how: How; document_id: string | null; consent_id: string | null; note: string | null; agreed_on: string;
  recorded_by: string | null; by_name: string | null; created_at: string; ended_at: string | null; ended_why: string | null; ended_by_name: string | null;
}
/** record: "OK to text" was ticked on the record. told: said to staff. website: the member's own choice there. */
export type How = 'record' | 'told' | 'paper' | 'consent_form' | 'website';
type Who = Pick<Person, 'object' | 'id' | 'memberId'>;

export const agreementsOf = (agencyId: string, object: string, id: string) => query<AgreementRow>(
  `select a.id, a.channel, a.address, a.basis, a.topics, a.how, a.document_id, a.consent_id, a.note, a.agreed_on::text as agreed_on, a.recorded_by, u.name as by_name, a.created_at, a.ended_at, a.ended_why, e.name as ended_by_name
     from msg_agreement a left join "user" u on u.id = a.recorded_by left join "user" e on e.id = a.ended_by where a.agency_id = $1 and a.person_object = $2 and a.person_id = $3 order by a.created_at desc limit 200`, [agencyId, object, id]);

/** What counts for this number today. A person whose record says yes and has no entry at all gave the number for their care: that is how it was before entries were kept. */
export async function agreementFacts(agencyId: string, person: Who, channel: 'sms' | 'email', address: string): Promise<AgreementFacts> {
  const open = await query<{ address: string; basis: 'number_given' | 'written'; topics: string[] }>(`select address, basis, topics from msg_agreement where agency_id = $1 and person_object = $2 and person_id = $3 and channel = $4 and ended_at is null order by created_at desc`, [agencyId, person.object, person.id, channel]);
  const mine = open.find((r) => r.address === address); if (mine) return { basis: mine.basis, topics: mine.topics };
  return open.length ? { basis: null, topics: [], otherNumber: open[0]!.address } : { basis: 'number_given', topics: [] };
}

/** Whether a text about appointments to this member rests on the number they gave for their care, so that it must stay short. */
export async function needsShortText(agencyId: string, memberId: string, phone: string, topic: Topic = 'appointments'): Promise<boolean> {
  const address = normalizeAddress('sms', phone); return address !== null && restsOnNumber(await agreementFacts(agencyId, { object: 'member', id: memberId, memberId }, 'sms', address), topic);
}

export interface NewAgreement { channel: 'sms' | 'email'; address: string; basis: 'number_given' | 'written'; topics?: Topic[]; how: How; documentId?: string | null; consentId?: string | null; note?: string | null; agreedOn: string; by: string | null; endWhy?: string }
/** Ends what was agreed for this number and adds the new entry. A written agreement without its topics or its proof is refused. */
export async function addAgreement(agencyId: string, person: Who, input: NewAgreement): Promise<string> {
  const topics = [...new Set(input.topics ?? [])]; const at = now();
  if (input.basis === 'written' && !topics.length) throw fieldError('topics', 'Choose what the agreement covers.');
  if (input.basis === 'written' && !input.documentId && !input.consentId && input.how !== 'website') throw fieldError('document_id', 'Add the signed agreement.');
  return transaction(async (q) => {
    await q(`update msg_agreement set ended_at = $6, ended_by = $7, ended_why = $8 where agency_id = $1 and person_object = $2 and person_id = $3 and channel = $4 and address = $5 and ended_at is null`, [agencyId, person.object, person.id, input.channel, input.address, at, input.by, input.endWhy ?? 'Replaced']);
    const [r] = await q<{ id: string }>(`insert into msg_agreement (agency_id, person_object, person_id, member_id, channel, address, basis, topics, how, document_id, consent_id, note, agreed_on, recorded_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
      [agencyId, person.object, person.id, person.memberId, input.channel, input.address, input.basis, topics, input.how, input.documentId ?? null, input.consentId ?? null, input.note ?? null, input.agreedOn, input.by, at]);
    // A new agreement for a number that opted out, given to staff, on paper or on the member website, ends the opt-out. A tick on the record alone does not: nobody may know there was one.
    if (input.how !== 'record') {
      const back = await q(`delete from msg_optout where agency_id = $1 and channel = $2 and address = $3 returning address`, [agencyId, input.channel, input.address]);
      if (back.length) await q(`insert into msg_consent_log (agency_id, channel, address, action, keyword, people, applied_at, source, created_by, created_at) values ($1,$2,$3,'start',null,$4,$5,$6,$7,$5)`, [agencyId, input.channel, input.address, JSON.stringify([{ object: person.object, id: person.id }]), at, input.how, input.by]);
    }
    return r!.id;
  });
}
/** Ends entries of a person, all or those that match. */
export const endAgreements = (agencyId: string, person: Pick<Who, 'object' | 'id'>, input: { channel: 'sms' | 'email'; why: string; by: string | null; id?: string; consentId?: string }) => query<{ id: string }>(
  `update msg_agreement set ended_at = $5, ended_by = $6, ended_why = $7 where agency_id = $1 and person_object = $2 and person_id = $3 and channel = $4 and ended_at is null and ($8::uuid is null or id = $8) and ($9::uuid is null or consent_id = $9) returning id`,
  [agencyId, person.object, person.id, input.channel, now(), input.by, input.why, input.id ?? null, input.consentId ?? null]);

const flagOf = (channel: 'sms' | 'email') => (channel === 'sms' ? 'ok_text' : 'ok_email');
const topicWords = (topics: Topic[]) => topics.map((t) => TOPICS[t].label).join(', ');

export interface RecordAgreement { object: 'member' | 'member_contact'; id: string; channel: 'sms' | 'email'; address: string; written: boolean; topics?: Topic[]; document_id?: string | null; agreed_on: string; note?: string | null }
/** Staff record what a person told them or signed. */
export async function recordAgreement(ctx: Ctx, input: RecordAgreement) {
  if (!ctx.can('conversation.edit')) throw forbidden(); const record = await getRecord(ctx, input.object, input.id);
  const person = await loadPerson(ctx.agency.id, input.object, input.id); if (!person) throw badRequest('The person no longer has a record.');
  const address = normalizeAddress(input.channel, input.address); const known = input.channel === 'sms' ? [person.phone, input.object === 'member' ? (record.phone_alt as string | null) : null, person.safePhone].map((p) => normalizeAddress('sms', p)) : [addressOf(person, 'email')];
  if (!address || !known.includes(address)) throw fieldError('address', `Choose ${input.channel === 'sms' ? 'a phone number' : 'the email address'} from the person’s record.`);
  if (input.agreed_on > agencyToday(ctx)) throw fieldError('agreed_on', 'The date cannot be in the future.');
  if (input.document_id) { const doc = await getRecord(ctx, 'document', input.document_id); if (doc.member_id !== person.memberId) throw fieldError('document_id', 'Choose a document of this member.'); }
  const id = await addAgreement(ctx.agency.id, person, { channel: input.channel, address, basis: input.written ? 'written' : 'number_given', topics: input.written ? input.topics : [], how: input.written ? 'paper' : 'told', documentId: input.written ? input.document_id : null, note: input.note, agreedOn: input.agreed_on, by: ctx.user.id });
  if (input.object === 'member' && record[flagOf(input.channel)] !== true && (input.channel === 'email' || address === addressOf(person, 'sms'))) await updateRecord(ctx, 'member', input.id, { [flagOf(input.channel)]: true }, { system: true, reason: 'Agreement recorded' });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: input.object, recordId: input.id, recordLabel: person.name, ip: ctx.ip, reason: input.note ?? null,
    summary: `Recorded the agreement to ${input.channel === 'sms' ? 'texts' : 'email'}${input.written ? ` in writing: ${topicWords(input.topics ?? [])}` : ', staff informed'}` });
  return { id };
}
export async function stopAgreement(ctx: Ctx, input: { object: 'member' | 'member_contact'; id: string; agreement_id: string; why: string }) {
  if (!ctx.can('conversation.edit')) throw forbidden(); await getRecord(ctx, input.object, input.id);
  const [row] = await query<{ channel: 'sms' | 'email' }>(`select channel from msg_agreement where agency_id = $1 and person_object = $2 and person_id = $3 and id = $4 and ended_at is null`, [ctx.agency.id, input.object, input.id, input.agreement_id]); if (!row) throw conflict('This agreement has already ended.');
  await endAgreements(ctx.agency.id, input, { channel: row.channel, why: input.why, by: ctx.user.id, id: input.agreement_id });
  const left = await query(`select 1 from msg_agreement where agency_id = $1 and person_object = $2 and person_id = $3 and channel = $4 and ended_at is null limit 1`, [ctx.agency.id, input.object, input.id, row.channel]);
  if (!left.length && input.object === 'member') await updateRecord(ctx, 'member', input.id, { [flagOf(row.channel)]: false }, { system: true, reason: `Agreement ended: ${input.why}` });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: input.object, recordId: input.id, recordLabel: null, ip: ctx.ip, reason: input.why, summary: `Ended an agreement to ${row.channel === 'sms' ? 'texts' : 'email'}` });
  return { ended: true };
}

/** The signed form "Text messages" (modules/consents): what was answered with yes, for the main number at that moment. */
export async function agreementFromConsent(ctx: Ctx, input: { memberId: string; consentId: string; topics: string[]; signedOn: string; by: string | null }): Promise<void> {
  const person = await loadPerson(ctx.agency.id, 'member', input.memberId); const address = person ? addressOf(person, 'sms') : null; if (!person || !address) return;
  const plain = (t: string) => t.replace(/_/g, '').toLowerCase(); const topics = TOPIC_KEYS.filter((t) => input.topics.some((x) => plain(x) === plain(t))); if (!topics.length) return;
  await addAgreement(ctx.agency.id, person, { channel: 'sms', address, basis: 'written', topics, how: 'consent_form', consentId: input.consentId, agreedOn: input.signedOn, by: input.by });
  if (person.okText !== true) await updateRecord(ctx, 'member', input.memberId, { ok_text: true }, { system: true, reason: 'Signed the agreement to texts' });
}

// "OK to text" and "OK to email" on the record, from any screen, an import or the member website, keep an entry too.
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object === 'consent' && record.type === 'text_messaging' && type === 'updated' && ['revoked', 'ended', 'superseded', 'expired'].includes(String(record.status))) {
    const gone = await endAgreements(ctx.agency.id, { object: 'member', id: String(record.member_id) }, { channel: 'sms', why: 'The signed agreement ended', by: ctx.user.id || null, consentId: record.id });
    const left = await query(`select 1 from msg_agreement where agency_id = $1 and person_object = 'member' and person_id = $2 and channel = 'sms' and ended_at is null limit 1`, [ctx.agency.id, record.member_id]);
    if (gone.length && !left.length) await updateRecord(ctx, 'member', String(record.member_id), { ok_text: false }, { system: true, reason: 'The signed agreement to texts ended' });
  }
  if (object !== 'member' || (type !== 'created' && type !== 'updated')) return;
  for (const channel of ['sms', 'email'] as const) {
    const flag = flagOf(channel); if (type === 'updated' && !changes?.[flag]) continue;
    const who: Who = { object: 'member', id: record.id, memberId: record.id }; const by = ctx.user.id || null;
    if (record[flag] === true) {
      const address = normalizeAddress(channel, (channel === 'sms' ? record.phone : record.email) as string | null); if (!address) continue;
      const has = await query(`select 1 from msg_agreement where agency_id = $1 and person_object = 'member' and person_id = $2 and channel = $3 and address = $4 and ended_at is null`, [ctx.agency.id, record.id, channel, address]);
      if (!has.length) await addAgreement(ctx.agency.id, who, { channel, address, basis: 'number_given', how: ctx.user.name.includes('member website') ? 'website' : 'record', agreedOn: agencyToday(ctx), by });
    } else if (type === 'updated') await endAgreements(ctx.agency.id, who, { channel, why: channel === 'sms' ? '“OK to text” was turned off' : '“OK to email” was turned off', by });
  }
});

/** Members who said yes before entries were kept get one for the number and address on file then, so that a later change of number is noticed. Safe to run at every start. */
export async function fillAgreements(): Promise<void> {
  for (const [channel, flag, column] of [['sms', 'ok_text', 'phone'], ['email', 'ok_email', 'email']] as const) {
    await query(`insert into msg_agreement (agency_id, person_object, person_id, member_id, channel, address, basis, how, agreed_on, created_at)
      select m.agency_id, 'member', m.id, m.id, '${channel}', ${channel === 'email' ? `lower(m.${column})` : `m.${column}`}, 'number_given', 'record', agency_day(m.agency_id, m.updated_at), $1 from o_member m
       where m.${flag} = true and m.deleted_at is null and coalesce(m.${column}, '') <> '' and not exists (select 1 from msg_agreement x where x.agency_id = m.agency_id and x.person_object = 'member' and x.person_id = m.id and x.channel = '${channel}')`, [now()]);
  }
}
/** The member website kept its own safe number and "unsafe to text". They are on the member's record now, where staff see them. */
export async function moveSafePhones(): Promise<void> {
  await query(`with old as (select p.account_id, a.member_id, a.agency_id, p.safe_number, p.unsafe_to_text from portal_prefs p join portal_account a on a.id = p.account_id where p.safe_number is not null or p.unsafe_to_text),
    moved as (update o_member m set safe_phone = coalesce(m.safe_phone, old.safe_number), unsafe_to_text = coalesce(m.unsafe_to_text, false) or old.unsafe_to_text from old where old.member_id = m.id and old.agency_id = m.agency_id)
    update portal_prefs p set safe_number = null, unsafe_to_text = false from old where old.account_id = p.account_id`);
}
