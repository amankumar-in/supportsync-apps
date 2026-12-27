// The records packet: every record that could answer a request, which of them go in, and the one bookmarked PDF that holds them.
// Works like MRO and Epic Release of Information: gather, check, review, build, release.
import { keepTags, saveTagged } from '../../lib/tagged-pdf.js';
import { htmlWords } from '../../lib/safe-html.js';
import { count, phoneText, usDay } from '../../lib/words.js';
import { PDFDocument, PDFHexString, PDFName, PDFNumber, StandardFonts, rgb, type PDFRef } from 'pdf-lib';
import { query } from '../../db/client.js';
import { openedFor, openTags } from '../../db/scope.js';
import { approvedTags, type SensitiveTag } from '../../platform/sensitive.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, ifMissing } from '../../lib/errors.js';
import { agencyPicklists, getRecord, picklistOptions, resolveObject } from '../../platform/engine.js';
import type { FieldDef, ObjectDef, RecordRow } from '../../platform/types.js';
import { sensitiveEpisodes } from '../members/episode-privacy.js';
import { ageOn, decideContact, type ContactFacts, type DenyReason, type Item as Asked, type MemberFacts } from '../portal/access.js';
import { count as counted, keepTally, WHY, type Tally } from '../portal/visibility.js';
import { amendmentPdf, amendmentsOf } from './amendment-text.js';
import { part2Page } from './disclosures.js';
import { MINOR_ALONE, MINOR_REASON, MINOR_SELF_REASON, PLACEMENT_REASON, rolledRows, SCOPE_OF, SECTIONS, SOURCES, type Source } from './packet-sources.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import { categoryOf, TAG_KIND } from '../health-exchange/sensitivity.js';
import { PRIOR_KIND } from '../migration/prior-tags.js';
import { HOLD_REASONS } from '../portal/release.js';
import { publishedForm } from '../clinical/forms.js';
import { readableItems, type RecItem } from '../clinical/reconciliation-items.js';
import { renderContent } from '../clinical/notes.js';
import { formContext } from '../clinical/common.js';
import type { Answers } from '../clinical/forms-eval.js';
import { imageToPdf, textToPdf } from '../documents/pdf.js';
import { readBlob } from '../documents/storage.js';
import { fileBytes, filesById } from '../messaging/files.js';
import { buildZip, uniqueNames } from '../documents/zip.js';
import { letterheadOf } from '../setup/brand.js';

/** The member's own secure messages. A representative has a conversation of their own and never sees these. */
const OWN_MESSAGES = `exists (select 1 from msg_message m join msg_participant p on p.thread_id = m.thread_id and p.ref_object = 'member' and p.ref_id = t.member_id where m.thread_id = t.id and m.channel = 'secure' and m.deleted_at is null and (m.author_ref_id = p.ref_id or m.recipient_participant_id = p.id))`;

export interface Item {
  id: string; object: string; record_id: string; section: string; label: string; item_date: string | null; sensitive: boolean; tags: string[] | null; state: 'included' | 'withheld' | 'hidden' | 'left_out'; state_reason: string | null;
  asked_by: string | null; asked_by_name: string | null; asked_reason: string | null; reviewer_id: string | null; reviewer_name: string | null; reviewer_license: string | null; ground: string | null; ground_code: string | null; blocking_exception: string | null; decided_at: string | null;
  second_reviewer_name: string | null; second_decision: string | null; second_reason: string | null; released: boolean;
}
/** The episodes whose existence is private, and the last and first day that was asked for. */
const windowOf = (r: RecordRow) => ({ from: r.from_date ? String(r.from_date).slice(0, 10) : null, to: r.to_date ? String(r.to_date).slice(0, 10) : null, own: r.requester === 'member' });
/** The items as this person may see them: a tagged one without its name for people approved for its tags, and not at all for everybody else. */
export async function itemsOf(ctx: Ctx, requestId: string): Promise<Item[]> {
  const all = await everyItem(ctx, requestId); if (!all.some((i) => i.tags?.length)) return all; const may = await approvedTags(ctx); const who = await memberOfRequest(ctx, requestId);
  return all.filter((i) => !i.tags?.length || i.tags.every((t) => may.includes(t as SensitiveTag))).map((i) => (i.tags?.length && !openHere(who, i.tags, may) ? { ...i, label: 'Restricted record' } : i));
}
const openHere = (memberId: string, tags: string[], may: SensitiveTag[]) => { const open = openedFor(memberId); return tags.length > 0 && tags.every((t) => may.includes(t as SensitiveTag) && open.includes(t)); };
const memberOfRequest = async (ctx: Ctx, requestId: string): Promise<string> => (await query<{ member_id: string | null }>(`select member_id from o_records_request where agency_id = $1 and id = $2`, [ctx.agency.id, requestId]))[0]?.member_id ?? '';
/** A packet with tagged records is built and given out only by a person who opened them. Nobody else learns why. */
export async function assertItemsOpen(ctx: Ctx, requestId: string): Promise<string[]> {
  const tags = [...new Set((await everyItem(ctx, requestId)).filter((i) => i.state === 'included').flatMap((i) => i.tags ?? []))]; if (!tags.length) return [];
  const may = await approvedTags(ctx); if (!tags.every((t) => may.includes(t as SensitiveTag))) throw badRequest('The privacy officer finishes this request. Ask them to take it over.');
  if (!openHere(await memberOfRequest(ctx, requestId), tags, may)) throw badRequest('Open the restricted records of this member first, then try again.'); return tags;
}
const everyItem = (ctx: Ctx, requestId: string) => query<Item>(`select id, object, record_id, section, label, item_date::text as item_date, sensitive, tags, state, state_reason, asked_by, asked_by_name, asked_reason, reviewer_id, reviewer_name, reviewer_license, ground, ground_code, blocking_exception, decided_at, second_reviewer_name, second_decision, second_reason, released
  from records_request_item where agency_id = $1 and request_id = $2 order by array_position($3::text[], section), item_date nulls first, label`, [ctx.agency.id, requestId, SECTIONS]);

interface Row { id: string; tags: string[] | null; label: string; day: string; until: string | null; own_messages: boolean; sensitive: boolean; episode: string | null }
/** The member's records of one type, each with its name, its day and whether it is restricted. */
async function rowsOf(ctx: Ctx, s: Source, def: ObjectDef, memberId: string, episodes: string[]): Promise<Row[]> {
  const linked = def.fields.some((f) => f.key === 'episode_id'); const typed = titleOf(s.object) === 'null::text' ? def.fields.find((f) => ['type', 'kind', 'domain'].includes(f.key) && f.type === 'picklist') : undefined; const mark = [s.sensitive ? `coalesce(t.${s.sensitive === true ? 'sensitive' : s.sensitive}, false)` : '', s.restricted ? `coalesce(${s.restricted}, false)` : '', linked ? 'coalesce(t.episode_id = any($3::uuid[]), false)' : ''].filter(Boolean).join(' or ');
  const tagged = def.fields.some((f) => f.key === 'sensitive_tags');
  const rows = await query<{ id: string; tags: string[] | null; number: string | null; day: string | null; until: string | null; own_messages: boolean; at: Date; sensitive: boolean; title: string | null; episode: string | null }>(
    `select t.id, ${tagged ? 't.sensitive_tags' : 'null::text[]'} as tags, ${def.fields.some((f) => f.key === 'number') ? 't.number' : 'null::text'} as number, (${s.day})::date::text as day, ${s.until ? `(${s.until})::date::text` : 'null::text'} as until, ${s.object === 'conversation' ? OWN_MESSAGES : 'false'} as own_messages, t.created_at as at, (${mark || 'false'}) as sensitive, ${typed ? `t.${typed.key}::text` : titleOf(s.object)} as title, ${linked ? 't.episode_id::text' : s.object === 'episode' ? 't.id::text' : 'null::text'} as episode
       from o_${s.object} t where t.agency_id = $1 and ${s.object === 'member' ? 't.id = $2' : 't.member_id = $2'} and $3::uuid[] is not null and t.deleted_at is null ${s.where ? `and ${s.where}` : ''}`, [ctx.agency.id, memberId, episodes]);
  const names = typed ? new Map((await picklistOptions(ctx.agency.id, typed.picklist!)).map((o) => [o.value, o.label])) : null; // the label of the type, never its stored value
  return rows.map((x) => ({ ...x, label: [s.object === 'member' ? 'Personal details' : def.label, names ? names.get(String(x.title)) : x.title, x.number].filter(Boolean).join(' · '), day: x.day ?? dayIn(ctx.agency.timezone, x.at) }));
}
/** Every single record a correction can be about, newest first. A person without access to restricted records does not see those. */
export async function listCandidates(ctx: Ctx, r: RecordRow): Promise<Array<{ object: string; record_id: string; label: string; sensitive: boolean }>> {
  const episodes = [...(await sensitiveEpisodes(ctx.agency.id, String(r.member_id))).keys()]; const out: Array<{ object: string; record_id: string; label: string; sensitive: boolean; day: string }> = [];
  for (const s of SOURCES.filter((x) => !x.rolled && x.object !== 'conversation')) {
    const def = await resolveObject(ctx.agency.id, s.object).catch(ifMissing(null)); if (!def) continue;
    for (const x of await rowsOf(ctx, s, def, String(r.member_id), episodes)) if (!x.sensitive || ctx.can('phi.sensitive')) out.push({ object: s.object, record_id: x.id, label: `${x.label}, ${day(x.day)}`, sensitive: x.sensitive, day: x.day });
  }
  return out.sort((a, b) => b.day.localeCompare(a.day)).map(({ day: _d, ...x }) => x);
}

const PACKET_WHY: Partial<Record<DenyReason, string>> = { minor_consent: 'The member consented to these services alone', outside_scope: 'The contact on file does not allow this part of the record', sensitive: 'Restricted record', outside_episode: 'The access given does not cover this episode' };
/** Lists every record of the member that the request could cover. Decisions already made on an item are kept. */
export async function gather(ctx: Ctx, r: RecordRow): Promise<{ found: number; drafts: number }> {
  const member = await getRecord(ctx, 'member', String(r.member_id), { system: true }); const today = agencyToday(ctx);
  const helper = r.requester === 'representative'; const outsider = ['third_party', 'court'].includes(String(r.requester));
  const contact = helper && r.contact_id ? await getRecord(ctx, 'member_contact', String(r.contact_id), { system: true }) : null;
  // A legal guardian stands in the member's place (45 CFR 164.502(g)). Anyone else sees what the contact on file allows, as in the member website.
  const facts: MemberFacts = { id: String(member.id), date_of_birth: member.date_of_birth as string | null, safety_hold: member.safety_hold === true, is_minor_consent: member.is_minor_consent === true }; const tally: Tally = new Map();
  const person = contact ? { ...(contact as unknown as ContactFacts & { outside_safety_hold?: boolean | null }), deleted: false } : null;
  const age = ageOn(member.date_of_birth as string | null, today); const minor = age === null || age < 18;
  const episodes = [...(await sensitiveEpisodes(ctx.agency.id, String(r.member_id))).keys()];
  const [grant] = helper ? await query<{ episodes: string[] }>(`select episodes from portal_grant where agency_id = $1 and contact_id = $2 and member_id = $3 and revoked_at is null and approved_at is not null order by created_at desc limit 1`, [ctx.agency.id, r.contact_id, r.member_id]) : [];
  const sections = new Set((r.scope as string[] | null) ?? []); const { from, to, own } = windowOf(r); const seen: string[] = [];
  const put = async (s: Source, i: { id: string; label: string; day: string; until?: string | null; sensitive: boolean; tags?: string[] | null; hidden: string | null; note?: string | null }) => {
    const outside = (sections.size > 0 && !sections.has(s.section)) || Boolean(from && (i.until ?? i.day) < from) || Boolean(to && i.day > to);
    // A third party gets only what the release names; restricted records stay out until a person puts them in.
    const guarded = i.hidden || own ? null : outsider && i.sensitive ? 'Restricted record: include it only if the release covers it' : s.section === 'placement' ? PLACEMENT_REASON : null;
    const state = i.hidden ? 'hidden' : outside || guarded ? 'left_out' : 'included'; seen.push(`${s.object}:${i.id}`);
    await query(
      `insert into records_request_item (agency_id, request_id, object, record_id, section, label, item_date, sensitive, state, state_reason, tags) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       on conflict (request_id, object, record_id) do update set label = excluded.label, item_date = excluded.item_date, sensitive = excluded.sensitive, tags = excluded.tags,
         state = case when excluded.state = 'hidden' or records_request_item.decided_at is null then excluded.state else records_request_item.state end,
         state_reason = case when excluded.state = 'hidden' or records_request_item.decided_at is null then excluded.state_reason else records_request_item.state_reason end`,
      [ctx.agency.id, r.id, s.object, i.id, s.section, i.label, i.day, i.sensitive, state, i.hidden ?? (outside ? 'Outside the request' : guarded ?? i.note ?? null), i.tags ?? null]);
  };
  // A note that a professional held back from the member website is given in a packet only after the reviewer has seen that.
  const holds = new Map((await query<{ note_id: string; reason: keyof typeof HOLD_REASONS }>(`select note_id, reason from portal_note_hold where agency_id = $1 and member_id = $2 and ended_at is null`, [ctx.agency.id, r.member_id])).map((h) => [h.note_id, HOLD_REASONS[h.reason]?.label]));
  for (const s of SOURCES) {
    const def = await resolveObject(ctx.agency.id, s.object).catch(ifMissing(null)); if (!def) continue;
    const scope = s.scope ?? SCOPE_OF[s.section];
    // The one visibility check, for a helper who asks (PORT-057); its answers are kept with their reasons.
    const ask = (item: Partial<Asked> = {}): string | null => { if (!helper) return null; const d = counted(tally, 'records_request', { scope }, decideContact(person, facts, { scope, ...item }, today, { inPlace: contact?.is_guardian === true, episodes: grant?.episodes })); return d.allow ? null : PACKET_WHY[d.reason] ?? WHY[d.reason]; };
    const closed = helper && person ? (() => { const d = decideContact(person, facts, { scope }, today, { inPlace: contact?.is_guardian === true }); return d.allow ? null : PACKET_WHY[d.reason] ?? WHY[d.reason]; })() : helper && facts.is_minor_consent ? PACKET_WHY.minor_consent! : null;
    if (s.rolled) {
      const rows = await rolledRows(ctx, s, String(r.member_id), { from, to, episodes, own }); if (!rows.length) continue;
      await put(s, { id: String(r.member_id), label: `${s.rolled.title} · ${rows.length}`, day: from ?? today, until: today, sensitive: false, hidden: closed }); continue;
    }
    const rows = await openTags('records request', () => rowsOf(ctx, s, def, String(r.member_id), episodes));
    for (const row of rows) await put(s, {
      // The name of a tagged record is not kept on the request: it is read again when an approved person builds the packet.
      id: row.id, label: row.tags ? `${def.label}, restricted` : row.label, day: row.day, until: row.until, sensitive: row.sensitive || Boolean(row.tags), tags: row.tags,
      hidden: helper && row.own_messages && !closed ? 'The member’s own messages' : (person ? ask({ sensitive: row.sensitive, episodeId: row.episode }) : closed),
      // A file cannot be searched for the address here, so a person looks.
      note: s.object === 'note' && holds.has(row.id) ? `Held from the member website: ${holds.get(row.id)}` : !own && s.section === 'document' && (member.confidential_address || member.confidential_phone) ? 'Check the file for the member’s confidential address or phone' : null,
    });
  }
  if (person) await keepTally(ctx.agency.id, String(r.member_id), { key: person.id, name: [contact!.first_name, contact!.last_name].filter(Boolean).join(' ') }, tally);
  // What is no longer on file, or has moved to another item, leaves the list. An answer that was given or released stays.
  await query(`delete from records_request_item where agency_id = $1 and request_id = $2 and not (object || ':' || record_id = any($3::text[])) and not released and state <> 'withheld' and object <> 'grievance'`, [ctx.agency.id, r.id, seen]);
  if ((helper || (own && age !== null)) && minor && !member.is_minor_consent) {
    const now_ = (await everyItem(ctx, r.id)).filter((i) => i.state === 'included' && !i.decided_at); const alone: string[] = [];
    // The parent's copy leaves out the care a minor can agree to alone; the minor's own copy holds only that care.
    for (const i of now_) if ([...(await kindsIn(ctx, [i], false)).kinds.keys()].some((k) => MINOR_ALONE.includes(k)) === helper) alone.push(i.id);
    if (alone.length) await query(`update records_request_item set state = 'left_out', state_reason = $4 where agency_id = $1 and request_id = $2 and id = any($3::uuid[])`, [ctx.agency.id, r.id, alone, helper ? MINOR_REASON : MINOR_SELF_REASON]);
  }
  const [d] = await query<{ n: number }>(`select ((select count(*) from o_note where agency_id = $1 and member_id = $2 and deleted_at is null and signed_at is null) + (select count(*) from o_form_response where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'draft' and practice_mode is not true))::int as n`, [ctx.agency.id, r.member_id]);
  return { found: (await itemsOf(ctx, r.id)).filter((i) => i.state === 'included').length, drafts: d!.n };
}
const titleOf = (object: string) => ({ document: 't.name', legacy_record: 't.title', form_response: 't.form_name', conversation: 't.subject', medication: 't.name', diagnosis: 't.description', lab_result: 't.test_name', allergy: 't.allergen', immunization: 't.vaccine', member_contact: `concat_ws(' ', t.first_name, t.last_name)`, health_history: 't.name', med_order: 't.name', prescription: 't.name', clinical_order: 't.summary', transition_event: 't.facility', custody_stay: 't.facility_name', remediation_item: 't.item', flex_fund: 't.purpose', foster_requirement: 't.name', foster_sibling: 't.name', abn_notice: 't.service_description' } as Record<string, string>)[object] ?? 'null::text';

/** Which kinds of protected information the included records hold, each with the first record it was found in. A diagnosis, medicine or result says it by its code or name; for text that a person wrote
 *  only a restricted mark is known (`unsorted`), and a person names the kind. */
export async function kindsIn(ctx: Ctx, items: Item[], minorConsent: boolean): Promise<{ kinds: Map<DisclosureCategory, string>; unsorted: Item[] }> {
  const kinds = new Map<DisclosureCategory, string>(); const unsorted: Item[] = []; const add = (k: DisclosureCategory, i: Item) => { if (!kinds.has(k)) kinds.set(k, i.label); };
  const coded = { diagnosis: ['problem', `select id, description as name, code, 'icd10' as system, null::text as why from o_diagnosis`], medication: ['medication', `select id, name, rxnorm_code as code, 'rxnorm' as system, indication as why from o_medication`], lab_result: ['result', `select id, test_name as name, loinc_code as code, 'loinc' as system, null::text as why from o_lab_result`] } as const;
  const facts = new Map<string, { name: string; code: string | null; system: string; why: string | null }>();
  for (const [object, [, sql]] of Object.entries(coded)) { const ids = items.filter((i) => i.object === object).map((i) => i.record_id); if (ids.length) for (const r of await query<{ id: string; name: string; code: string | null; system: string; why: string | null }>(`${sql} where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids])) facts.set(r.id, r); }
  // The prior system said which kind a restricted record of it is.
  const prior = items.filter((i) => i.object === 'legacy_record' && i.sensitive).map((i) => i.record_id); const said = new Map(prior.length ? (await openTags('records request', () => query<{ id: string; sensitivity: string | null }>(`select id, sensitivity from o_legacy_record where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, prior]))).map((r) => [r.id, PRIOR_KIND[r.sensitivity ?? '']]) : []);
  for (const i of items) {
    const known = said.get(i.record_id); if (known) add(known, i);
    if (i.tags?.length) { for (const t of i.tags) if (TAG_KIND[t] || !known) add(TAG_KIND[t] ?? 'general_medical', i); if (i.tags.some((t) => TAG_KIND[t])) continue; }
    if (known) continue;
    if (['claim', 'member_statement', 'coverage'].includes(i.object)) { add('health_insurance', i); continue; }
    const f = facts.get(i.record_id); const kind = categoryOf({ kind: f ? coded[i.object as keyof typeof coded][0] : 'text', name: f?.name ?? i.label, code: f?.code ?? null, system: (f?.system ?? null) as never, sensitive: i.sensitive, data: { indication: f?.why } });
    if (kind === 'unsorted') unsorted.push(i); else add(minorConsent && ['general_medical', 'mental_health'].includes(kind) ? 'minor_consent_service' : kind, i);
  }
  return { kinds, unsorted };
}

// ---------- Turning records into pages ----------

type Labels = Map<string, Map<string, string>>;
const labelsFor = async (ctx: Ctx): Promise<Labels> => new Map((await agencyPicklists(ctx.agency.id)).map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))]));
const day = (v: unknown) => { const text = v instanceof Date ? v.toISOString() : String(v); return /^\d{4}-\d{2}-\d{2}/.test(text) ? usDay(text.slice(0, 10)) : text; };
const moment = (ctx: Ctx, v: unknown) => new Date(v as string).toLocaleString('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium', timeStyle: 'short' });

function show(ctx: Ctx, f: FieldDef, r: RecordRow, labels: Labels): string | null {
  const v = r[f.key] ?? (r.custom as Record<string, unknown> | undefined)?.[f.key];
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || f.type === 'json') return null;
  const pickLabel = (x: unknown) => labels.get(f.picklist ?? '')?.get(String(x)) ?? String(x);
  switch (f.type) {
    case 'lookup': case 'user': return (r._labels as Record<string, string> | undefined)?.[f.key] || null;
    case 'picklist': return pickLabel(v);
    case 'multipicklist': return (v as unknown[]).map(pickLabel).join(', ');
    case 'tags': return (v as unknown[]).join(', ');
    case 'boolean': return v === true ? 'Yes' : 'No';
    case 'date': return day(v);
    case 'datetime': return moment(ctx, v);
    case 'currency': return `$${Number(v).toFixed(2)}`;
    default: return f.type === 'richtext' && f.custom ? htmlWords(String(v)) : String(v);
  }
}
/** A line that starts like a heading or list mark in the record's own text must not change the layout. */
const plain = (s: string) => s.split('\n').map((l) => (/^(#{1,2} |-{3,}\s*$|\*\*)/.test(l) ? ` ${l}`.replace(/^ -/, ' –') : l)).join('\n');
/** Internal bookkeeping that is not part of the care record. */
const SKIP = new Set(['content_hash', 'number', 'link_token_hash', 'claims_hold', 'starred', 'sha256', 'draft_version', 'visit_id', 'lineage_id', 'outside_id']);

/** Fields that nobody but the member gets: how to reach a person whose address or phone is confidential, why it is, and whether a child gets substance use treatment. */
const PRIVATE_FIELDS = /^(confidential_|safety_|location_notes$|unsafe_|child_treatment$)/;
/** Takes the member's confidential address and phone out of the text for anyone but the member. */
function guard(member: RecordRow, own: boolean): (text: string) => string {
  if (own) return (t) => t;
  const hide: RegExp[] = []; const safe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (member.confidential_address && member.street) hide.push(new RegExp(`${safe(String(member.street).trim())}[^\\n]*`, 'gi'));
  if (member.confidential_phone) for (const p of [member.phone, member.phone_alt]) { const d = String(p ?? '').replace(/\D/g, '').slice(-10); if (d.length === 10) hide.push(new RegExp(`\\(?${d.slice(0, 3)}\\)?[ .-]*${d.slice(3, 6)}[ .-]*${d.slice(6)}`, 'g')); }
  return (t) => hide.reduce((x, re) => x.replace(re, '[removed]'), t);
}

/** A grievance goes out only when the Privacy Officer adds it: what the member said and the answer, never the review behind it or the staff member it is about. */
const GRIEVANCE_FIELDS = new Set(['number', 'kind', 'received_on', 'category', 'own_words', 'wanted_outcome', 'decision_type', 'service_appealed', 'notice_on', 'outcome', 'resolved_on', 'resolution', 'plan_filed_on', 'plan_reference']);
/** The member's grievances that are not in the packet yet. One about the person asking is left out without a word. */
export const grievancesToAdd = (ctx: Ctx, r: RecordRow) => query<{ id: string; number: string; kind: string; category: string | null; received_on: string }>(`select g.id, g.number, g.kind, g.category, g.received_on::text as received_on from o_grievance g where g.agency_id = $1 and g.member_id = $2 and g.deleted_at is null and g.subject_user_id is distinct from $4 and not exists (select 1 from records_request_item i where i.request_id = $3 and i.object = 'grievance' and i.record_id = g.id) order by g.received_on desc`, [ctx.agency.id, r.member_id, r.id, ctx.user.id]);
/** Whose age decides what stays off a copy, and the facts that decide which questions were asked. */
const copyOf = async (ctx: Ctx, r: RecordRow) => { const { facts, age } = await formContext(ctx, String(r.member_id), r.episode_id as string | null); return { facts, minor: age !== null && age < 18 }; };
export async function addGrievances(ctx: Ctx, r: RecordRow, ids: string[], reason: string): Promise<string[]> {
  const chosen = (await grievancesToAdd(ctx, r)).filter((g) => ids.includes(g.id));
  for (const g of chosen) await query(`insert into records_request_item (agency_id, request_id, object, record_id, section, label, item_date, sensitive, state, state_reason, decided_at) values ($1,$2,'grievance',$3,'document',$4,$5,true,'included',$6,$7) on conflict do nothing`, [ctx.agency.id, r.id, g.id, `${g.kind === 'appeal' ? 'Appeal' : 'Grievance'} ${g.number}`, g.received_on, reason, now()]);
  return chosen.map((g) => g.number);
}
/** What a conversation holds for a packet: the messages that were sent or received, with their files. Staff notes to each other stay out. */
const packetMessages = (agencyId: string, threadId: string) => query<{ at: Date; author_name: string | null; on_behalf_of: string | null; direction: string; body: string; attachments: Array<{ id: string; name: string }> | null }>(
  `select created_at as at, author_name, on_behalf_of, direction, body, attachments from msg_message where agency_id = $1 and thread_id = $2 and deleted_at is null and direction <> 'internal' and status <> 'blocked' order by created_at`, [agencyId, threadId]);

async function textOf(ctx: Ctx, item: Item, labels: Labels, request: RecordRow, member: RecordRow, episodes: string[]): Promise<string> {
  const source = SOURCES.find((s) => s.object === item.object); const { from, to, own } = windowOf(request);
  if (source?.rolled) {
    const rows = await rolledRows(ctx, source, String(request.member_id), { from, to, episodes, own }); const label = (list: string, v: unknown) => (v ? labels.get(list)?.get(String(v)) ?? '' : '');
    if (item.object === 'calendar_event') return rows.map((r) => [`**${moment(ctx, r.start_at)}**`, `${[r.type, r.staff && `with ${r.staff}`, r.place ?? label('event_location_type', r.location_type)].filter(Boolean).join(', ')}`, r.attendance ? label('group_attendance', r.attendance) : label('appointment_status', r.status), r.cancel_reason && `Reason: ${label('appointment_cancel_reason', r.cancel_reason) || plain(String(r.cancel_reason))}`].filter(Boolean).join('\n')).join('\n');
    const def = await resolveObject(ctx.agency.id, item.object); const [head, ...rest] = source.rolled.fields.map((k) => def.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f));
    return rows.map((r) => `**${show(ctx, head!, r as RecordRow, labels) ?? 'No date'}**\n${rest.map((f) => { const t = show(ctx, f, r as RecordRow, labels); return t ? `${f.label}: ${plain(t)}` : ''; }).filter(Boolean).join('; ')}`).join('\n');
  }
  // The request was already checked: reading each item as the system keeps a reader's own role from silently thinning the packet.
  const r = await getRecord(ctx, item.object, item.record_id, { system: true });
  const def = await resolveObject(ctx.agency.id, item.object);
  const lines: string[] = []; const address = !own && item.object === 'member' && member.confidential_address === true; const phones = !own && item.object === 'member' && member.confidential_phone === true;
  for (const f of def.fields) {
    if (item.object === 'grievance' && !GRIEVANCE_FIELDS.has(f.key)) continue;
    if (SKIP.has(f.key) || (!own && PRIVATE_FIELDS.test(f.key)) || (address && ['street', 'unit', 'city', 'state', 'zip', 'county'].includes(f.key)) || (phones && f.key.startsWith('phone'))) continue;
    const text = show(ctx, f, r, labels); if (text !== null) lines.push(text.length > 90 || text.includes('\n') ? `**${f.label}**\n${plain(text)}` : `${f.label}: ${plain(text)}`);
  }
  if (item.object === 'medication_reconciliation') {
    r.items = await readableItems(ctx, String(r.member_id), (r.items as RecItem[] | null) ?? [], own);
    const say = (list: string, v: unknown) => (v ? labels.get(list)?.get(String(v)) ?? String(v) : '');
    lines.push('## Medications and decisions', ...((r.items as Array<Record<string, unknown>> | null) ?? []).map((m) => `- ${plain([m.name, m.dose, say('med_route', m.route), m.frequency].filter(Boolean).join(', '))}${m.action ? `: ${say('med_rec_action', m.action)}` : ''}${m.new_dose || m.new_frequency ? `, now ${[m.new_dose, m.new_frequency].filter(Boolean).join(', ')}` : ''}${m.note ? `. ${plain(String(m.note))}` : ''}`));
  }
  if (item.object === 'med_order') {
    const doses = await query<{ at: Date; outcome: string; amount: string | null; unit: string | null; given_by_name: string | null; reason: string | null; effect_note: string | null; day: string }>(`select at, outcome, amount, unit, given_by_name, reason, effect_note, agency_day($1, at)::text as day from o_med_dose where agency_id = $1 and order_id = $2 and deleted_at is null order by at`, [ctx.agency.id, item.record_id]);
    const inside = doses.filter((d) => (!from || d.day >= from) && (!to || d.day <= to));
    if (inside.length) lines.push('## Doses', ...inside.map((d) => `- ${moment(ctx, d.at)}: ${labels.get('dose_outcome')?.get(d.outcome) ?? d.outcome}${d.amount ? `, ${[d.amount, d.unit].filter(Boolean).join(' ')}` : ''}${d.given_by_name ? `, ${d.given_by_name}` : ''}${d.reason ? `. ${plain(d.reason)}` : ''}${d.effect_note ? `. ${plain(d.effect_note)}` : ''}`));
  }
  if (item.object === 'form_response') {
    const { definition } = await publishedForm(ctx, String(r.form_id), Number(r.version) || undefined);
    lines.push('## Answers', plain(renderContent(definition, (r.answers ?? {}) as Answers, await copyOf(ctx, r))));
  }
  if (item.object === 'care_plan') {
    const goalDef = await resolveObject(ctx.agency.id, 'care_plan_goal');
    for (const g of await query<{ id: string }>(`select id from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position nulls last, created_at`, [ctx.agency.id, item.record_id])) {
      const goal = await getRecord(ctx, 'care_plan_goal', g.id, { system: true });
      lines.push('## Goal', ...goalDef.fields.map((f) => { const t = SKIP.has(f.key) ? null : show(ctx, f, goal, labels); return t === null ? '' : `${f.label}: ${plain(t)}`; }).filter(Boolean));
      for (const step of await query<{ id: string }>(`select id from o_care_plan_intervention where agency_id = $1 and goal_id = $2 and deleted_at is null order by created_at`, [ctx.agency.id, g.id])) {
        const s = await getRecord(ctx, 'care_plan_intervention', step.id, { system: true }); lines.push(`- ${plain(String(s._name ?? s.description ?? ''))}`);
      }
    }
  }
  for (const a of (Array.isArray(r.amendments) ? r.amendments : []) as Array<{ at: string; by_name: string; reason: string; text: string }>) lines.push('## Amendment', `${moment(ctx, a.at)} · ${a.by_name} · ${a.reason}`, plain(a.text));
  if (item.object === 'conversation') {
    const messages = await packetMessages(ctx.agency.id, item.record_id);
    lines.push('## Messages', ...messages.map((m) => `**${moment(ctx, m.at)} · ${m.author_name ?? (m.direction === 'in' ? 'Member' : ctx.agency.name)}${m.on_behalf_of ? ` for ${plain(m.on_behalf_of)}` : ''}**\n${plain(m.body)}${m.attachments?.length ? `\nFiles, sent along as they are: ${m.attachments.map((a) => plain(a.name)).join(', ')}` : ''}`));
  }
  return lines.join('\n');
}

interface Mark { title: string; page: number; level: 0 | 1 }
/** pdf-lib has no bookmarks of its own, so the outline is written as the PDF standard describes it (ISO 32000, 12.3.3). */
function addBookmarks(doc: PDFDocument, marks: Mark[]): void {
  const tops = marks.filter((m) => m.level === 0); if (!tops.length) return;
  const c = doc.context; const pages = doc.getPages(); const root = c.nextRef();
  const refs = new Map<Mark, PDFRef>(marks.map((m) => [m, c.nextRef()]));
  const kids = (top: Mark) => { const from = marks.indexOf(top) + 1; const to = marks.findIndex((m, i) => i >= from && m.level === 0); return marks.slice(from, to < 0 ? undefined : to); };
  const write = (list: Mark[], parent: PDFRef) => list.forEach((m, i) => {
    const children = m.level === 0 ? kids(m) : [];
    const dict = c.obj({ Title: PDFHexString.fromText(m.title), Parent: parent, Dest: [pages[m.page]!.ref, PDFName.of('Fit')] });
    if (i > 0) dict.set(PDFName.of('Prev'), refs.get(list[i - 1]!)!);
    if (i < list.length - 1) dict.set(PDFName.of('Next'), refs.get(list[i + 1]!)!);
    if (children.length) { dict.set(PDFName.of('First'), refs.get(children[0]!)!); dict.set(PDFName.of('Last'), refs.get(children.at(-1)!)!); dict.set(PDFName.of('Count'), PDFNumber.of(-children.length)); write(children, refs.get(m)!); }
    c.assign(refs.get(m)!, dict);
  });
  write(tops, root);
  c.assign(root, c.obj({ Type: 'Outlines', First: refs.get(tops[0]!)!, Last: refs.get(tops.at(-1)!)!, Count: tops.length }));
  doc.catalog.set(PDFName.of('Outlines'), root); doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

export const WITHHELD_NOTICE = 'Some records were not included. You can ask why and ask for a review.';
export interface Packet { data: Uint8Array; mime: string; extension: 'pdf' | 'zip'; pages: number; items: Item[]; separate: string[] }

/** Builds the packet from the included items only. What was left out is told to a member; for a representative nothing says that more exists. */
export async function buildPacket(ctx: Ctx, r: RecordRow, memberName: string, part2ConsentId: string | null = null): Promise<Packet> {
  const all = await itemsOf(ctx, r.id); const items = all.filter((i) => i.state === 'included');
  if (!items.length) throw badRequest('No records are included. Include at least one record first.');
  const labels = await labelsFor(ctx); const sections = labels.get('records_section') ?? new Map<string, string>();
  const doc = await PDFDocument.create(); doc.setTitle(`Records ${r.number}`); doc.setProducer('SupportSync'); doc.setCreator('SupportSync');
  const marks: Mark[] = []; const files: Array<{ name: string; data: Buffer }> = []; const separate: string[] = [];
  const append = async (bytes: Uint8Array | Buffer) => { const src = await PDFDocument.load(bytes, { updateMetadata: false }); keepTags(src); for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p); };
  const member = await getRecord(ctx, 'member', String(r.member_id), { system: true }); const episodes = [...(await sensitiveEpisodes(ctx.agency.id, String(r.member_id))).keys()]; const guarded = guard(member, r.requester === 'member');
  const corrections = await amendmentsOf(ctx, String(r.member_id), items.map((i) => ({ object: i.object, id: i.record_id })));
  const bodies: Array<{ item: Item; bytes?: Uint8Array | Buffer }> = [];
  for (const item of items) {
    const old = item.object === 'legacy_record' ? await getRecord(ctx, 'legacy_record', item.record_id, { system: true }) : null;
    // The files of its messages go along as the original files (COMM-012).
    if (item.object === 'conversation') {
      const kept = await filesById(ctx.agency.id, (await packetMessages(ctx.agency.id, item.record_id)).flatMap((m) => (m.attachments ?? []).map((a) => a.id)));
      for (const file of kept) files.push({ name: file.name, data: await fileBytes(file) });
    }
    if (item.object !== 'document' && !old?.sha256) { bodies.push({ item, bytes: await textToPdf({ title: item.label, body: `# ${item.label}\n${guarded(await textOf(ctx, item, labels, r, member, episodes))}`, agencyName: ctx.agency.name, noFooter: true }) }); continue; }
    const d = old ? { ...old, name: old.file_name ?? old.title } : await getRecord(ctx, 'document', item.record_id, { system: true }); const raw = await readBlob(ctx.agency.id, String(d.sha256));
    let bytes: Uint8Array | Buffer | undefined;
    // A locked or damaged PDF, or a file with no pages (a spreadsheet, a recording), goes along as the original file.
    try { if (d.mime === 'application/pdf') { await PDFDocument.load(raw, { updateMetadata: false }); bytes = raw; } else if (d.mime === 'image/png' || d.mime === 'image/jpeg') bytes = await imageToPdf(raw, String(d.mime), String(d.name)); } catch { bytes = undefined; }
    if (!bytes) { files.push({ name: String(d.name), data: raw }); separate.push(item.label); }
    bodies.push({ item, bytes });
  }
  const withheld = all.some((i) => i.state === 'withheld') && r.requester === 'member';
  const listed = [...new Set(items.map((i) => i.section))].map((s) => `## ${sections.get(s) ?? s}\n${items.filter((i) => i.section === s).map((i) => `- ${plain(i.label)}${i.item_date ? `, ${day(i.item_date)}` : ''}${separate.includes(i.label) ? ' (separate file)' : ''}`).join('\n')}`).join('\n');
  await append(await textToPdf({ title: 'Records', agencyName: ctx.agency.name, letterhead: { ...await letterheadOf(ctx.agency, { paper: 'records' }), footer: null }, noFooter: true, body: `# Records of ${memberName}\nRequest: ${r.number}\nReceived: ${day(r.received_on)}\nPrepared: ${day(dayIn(ctx.agency.timezone, now()))}\nPrepared by: ${ctx.agency.name}${ctx.agency.phone ? `, ${phoneText(ctx.agency.phone)}` : ''}\n${withheld ? `\n**${WITHHELD_NOTICE}**\n` : ''}\n# Contents\n${count(items.length, 'record')}\n${listed}` }));
  marks.push({ title: 'Contents', page: 0, level: 0 });
  // Substance use treatment records leave with the federal notice and the scope of the consent (42 CFR 2.32).
  if (part2ConsentId) { marks.push({ title: 'Notice to the recipient', page: doc.getPageCount(), level: 0 }); await append(await part2Page(ctx, String(r.member_id), part2ConsentId)); }
  let section = '';
  for (const { item, bytes } of bodies) {
    if (!bytes) continue;
    const page = doc.getPageCount(); await append(bytes);
    // A correction, or a denied one with the member's statement, goes along with its record (45 CFR 164.526(c)(1) and (d)(5)).
    for (const a of corrections.filter((x) => x.records.some((c) => c.object === item.object && c.record_id === item.record_id))) await append(await amendmentPdf(ctx, a));
    if (item.section !== section) { section = item.section; marks.push({ title: sections.get(section) ?? section, page, level: 0 }); }
    marks.push({ title: `${item.label}${item.item_date ? ` · ${day(item.item_date)}` : ''}`, page, level: 1 });
  }
  const font = await doc.embedFont(StandardFonts.Helvetica); const total = doc.getPageCount();
  doc.getPages().forEach((p, i) => p.drawText(`${r.number} · Page ${i + 1} of ${total}`, { x: 24, y: 14, size: 8, font, color: rgb(0.4, 0.4, 0.45) }));
  addBookmarks(doc, marks);
  const pdf = await saveTagged(doc);
  if (!files.length) return { data: pdf, mime: 'application/pdf', extension: 'pdf', pages: total, items, separate };
  const names = uniqueNames([`Records ${r.number}.pdf`, ...files.map((f) => f.name)]);
  return { data: buildZip([Buffer.from(pdf), ...files.map((f) => f.data)].map((data, i) => ({ name: names[i]!, data })), now()), mime: 'application/zip', extension: 'zip', pages: total, items, separate };
}
