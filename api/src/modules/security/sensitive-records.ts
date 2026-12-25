// Working with tagged records: the one neutral entry on a member, opening with a reason, putting a tag on and taking it off, and the privacy officer's
// approvals. The rules are in platform/sensitive.ts, and the database enforces them (db/tags.ts).
// Precedents: Epic break-the-glass (reason, time, every view logged), Box Shield labels (who may use a label is decided per role).
// For counsel: the reasons in the list, how long an opening lasts, and whether approving a role is enough for Part 2 records.
import { storedValues } from '../../platform/sealed-fields.js';
import { heldIds } from '../../platform/staff-roles.js';
import { sealBlobs } from '../documents/storage.js';
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { inAgency, openedFor, openTags } from '../../db/scope.js';
import { TAG_CHILDREN, TAG_RECORDS, tagKeyReady } from '../../db/tags.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, ifMissing, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl, sealedColumns, tableOf } from '../../platform/ddl.js';
import { closedRecords, getRecord, listRecords, onRecordEvent, picklistOptions } from '../../platform/engine.js';
import { allObjects, getObject } from '../../platform/registry.js';
import type { ObjectDef } from '../../platform/types.js';
import { part2Mode } from './part2-mode.js';
import { approvedTags, endsAt, IDLE_MINUTES, MOST_HOURS, SENSITIVE_TAGS, TAG_KEYS, tagsOfMember, type SensitiveTag, type TagOpening } from '../../platform/sensitive.js';
import { TRAINEE_SQL } from '../../platform/trainee-grants.js';
import { isTrainee } from '../../platform/staff-roles.js';
import { allowedForAi, allowForAi, endForAi } from '../ai/opened.js';
import { assistantScope } from '../assistant/scope.js';
import { closeTask, createTask, notify, said, type Said } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { nextBusinessDay } from '../foster/placements.js';
import { systemCtx, systemCtxFor } from '../workflow/store.js';

const taggable = () => allObjects().filter((o) => o.fields.some((f) => f.key === 'sensitive_tags'));
const byAPerson = () => { if (assistantScope()) throw forbidden('The assistant can’t open restricted records. Open them yourself.'); };
const log = (ctx: Ctx, action: string, memberId: string | null, summary: string, reason?: string | null, restricted = false, changes?: Record<string, { from: unknown; to: unknown }>) =>
  audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: memberId ? 'member' : 'agency', recordId: memberId ?? ctx.agency.id, summary, reason, restricted, changes, ip: ctx.ip, userAgent: ctx.userAgent });
const words = (tags: readonly string[]) => tags.map((t) => SENSITIVE_TAGS[t as SensitiveTag] ?? t).join(', ');
/** The tag for substance use treatment records is there once the agency has said that it handles them (PLAT-052). */
const PART2_OFF = 'Turn on Part 2 mode in Compliance settings first.';
const inUse = async (ctx: Ctx): Promise<SensitiveTag[]> => { const [a] = await query<{ settings: Record<string, unknown> | null }>(`select settings from agency where id = $1`, [ctx.agency.id]); return part2Mode(a?.settings) ? TAG_KEYS : TAG_KEYS.filter((t) => t !== 'part2'); };
const TAG = z.enum(TAG_KEYS as [SensitiveTag, ...SensitiveTag[]]);

/** The tags of this member that this person could open. Empty for everybody else, who must not learn that there is something. */
const within = async (ctx: Ctx, memberId: string): Promise<SensitiveTag[]> => { const may = await approvedTags(ctx, memberId); if (!may.length) return []; const has = await tagsOfMember(ctx.agency.id, memberId, taggable().map((o) => tableOf(o))); return may.filter((t) => has.includes(t)); };
/** What is opened: everything restricted on a member, or one record by itself, such as a referral of somebody who is no member yet. */
interface Subject { /** Whom a single record is about: its records are opened together, through the member. */ of?: string | null; memberId: string | null; object: string | null; recordId: string | null; tags: SensitiveTag[] }
const ABOUT = { member_id: z.uuid('Member is required.').optional().describe('The member. Leave out for one record.'), object: z.string().max(60).optional().describe('For one record: its kind, such as referral.'), record_id: z.uuid().optional().describe('For one record: its id.') };
/** Checks that the person may reach the member or the record at all. A record without a tag, or with one they may not open, answers as if there was nothing. */
async function subjectOf(ctx: Ctx, i: { member_id?: string; object?: string; record_id?: string }): Promise<Subject> {
  if (i.member_id) { await getRecord(ctx, 'member', i.member_id); return { memberId: i.member_id, object: null, recordId: null, tags: await within(ctx, i.member_id) }; }
  if (!i.object || !i.record_id) throw badRequest('Choose a member or a record.'); const learning = isTrainee(ctx); const known = learning ? [] : await approvedTags(ctx);
  const [r] = known.length || learning ? await closedRecords(ctx, i.object, [i.record_id]) : []; const may = learning ? await approvedTags(ctx, (r?.member_id as string | null | undefined) ?? null) : known; const has = (r?.sensitive_tags as SensitiveTag[] | undefined) ?? [];
  return { of: (r?.member_id as string | null | undefined) ?? null, memberId: null, object: i.object, recordId: i.record_id, tags: has.every((t) => may.includes(t)) ? has : [] };
}
const logAbout = (ctx: Ctx, action: string, s: { member_id?: string | null; object?: string | null; record_id?: string | null }, summary: string, reason: string | null = null, restricted = false) =>
  audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: s.object ?? 'member', recordId: s.record_id ?? s.member_id!, summary, reason, restricted, ip: ctx.ip, userAgent: ctx.userAgent });
const running = async (ctx: Ctx, s: Pick<Subject, 'memberId' | 'recordId'>): Promise<TagOpening | null> => (await query<TagOpening>(`select * from tag_opening where agency_id = $1 and coalesce(record_id, member_id) = $2 and user_id = $3 and ended_at is null order by opened_at desc limit 5`, [ctx.agency.id, s.recordId ?? s.memberId, ctx.user.id])).find((o) => endsAt(o) > now()) ?? null;

/** What allows the use of substance use treatment records (PLAT-053), with the section of 42 CFR Part 2. A consent is looked up, never taken on somebody's word; the others are the person's own statement, logged with their name. */
const PART2_BASIS = {
  consent: 'The member’s signed consent', program: 'I treat the member in the program that made these records (42 CFR 2.12(c)(3))', emergency: 'Medical emergency (42 CFR 2.51)', audit: 'Audit or evaluation (42 CFR 2.53)', court_order: 'Court order (42 CFR 2.61)',
} as const;
async function part2Basis(ctx: Ctx, s: Subject, basis: keyof typeof PART2_BASIS | null | undefined): Promise<string | null> {
  if (!s.tags.includes('part2')) return null; if (!basis) throw fieldError('basis', 'Basis is required for substance use treatment records.');
  if (basis === 'consent') {
    const member = s.memberId ?? s.of; if (!member) throw fieldError('basis', 'There is no member record yet, so no consent is on file. Choose another basis.'); const { canDisclose } = await import('../clinical/consents.js');
    const answer = await openTags('consent check', () => canDisclose(ctx, { memberId: member, category: 'sud_part2', recipientName: ctx.agency.name, purpose: 'treatment' })); if (!answer.allowed) throw fieldError('basis', 'No consent in effect covers substance use treatment records. Ask the member for one, or choose another basis.');
  }
  return PART2_BASIS[basis];
}

defineAction({
  name: 'get_restricted_records', title: 'See whether restricted records can be opened', effect: 'read', permission: ['member.view'],
  description: 'For one member, or for one record by itself: whether there is something restricted that you may open with a reason. It says nothing else, and nothing at all to anybody without approval.',
  input: z.object(ABOUT),
  run: async (ctx, i) => {
    if (assistantScope()) return { present: false }; const s = await subjectOf(ctx, i); if (!s.tags.length) return { present: false };
    const open = await running(ctx, s); return { present: true, ...(s.of ? { member_id: s.of } : {}), idle_minutes: IDLE_MINUTES, ...(s.tags.includes('part2') ? { bases: Object.entries(PART2_BASIS).map(([value, label]) => ({ value, label })) } : {}), opening: open && { id: open.id, ends_at: endsAt(open) } };
  },
});

defineAction({
  name: 'open_restricted_records', title: 'Open restricted records', effect: 'final', permission: ['member.view'],
  description: 'Opens the restricted records of one member, or one restricted record by itself, for you, with a reason. Each opening and each record you read is logged.',
  input: z.object({
    ...ABOUT, reason: z.string().min(1, 'Reason is required.').describe('A value from the list of reasons for opening restricted records.'),
    details: z.string({ error: 'Details are required.' }).trim().min(10, 'Describe the need in at least 10 characters.').max(1000).describe('Why these records are needed now.'),
    basis: z.enum(Object.keys(PART2_BASIS) as [keyof typeof PART2_BASIS, ...Array<keyof typeof PART2_BASIS>]).nullish().describe('For substance use treatment records: what allows this use.'),
  }),
  run: async (ctx, i) => {
    byAPerson(); const s = await subjectOf(ctx, i); const about = { member_id: s.memberId, object: s.object, record_id: s.recordId }; const reason = (await picklistOptions(ctx.agency.id, 'restricted_open_reason')).find((o) => o.value === i.reason && o.active !== false); if (!reason) throw fieldError('reason', 'Reason: choose one from the list.');
    const { tags } = s;
    // The same words whether there is nothing or only something this person may not open.
    if (!tags.length) { await logAbout(ctx, 'restricted_refused', about, 'Refused: tried to open restricted records', `${reason.label}. ${i.details}`); throw notFound('Restricted records'); }
    const open = await running(ctx, s); if (open) return { id: open.id, ends_at: endsAt(open) };
    const basis = await part2Basis(ctx, s, i.basis); const at = now(); const [o] = await query<TagOpening>(`insert into tag_opening (agency_id, member_id, user_id, user_name, tags, reason, details, opened_at, used_at, object, record_id, basis) values ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11) returning *`, [ctx.agency.id, s.memberId, ctx.user.id, ctx.user.name, tags, reason.label, i.details, at, s.object, s.recordId, basis]);
    await logAbout(ctx, 'restricted_opened', about, 'Restricted records opened', [reason.label, basis, i.details].filter(Boolean).join('. '), true); return { id: o!.id, ends_at: endsAt(o!) };
  },
});

defineAction({
  name: 'close_restricted_records', title: 'Close restricted records', effect: 'change', permission: ['member.view'], description: 'Ends your opening of a member’s restricted records before its time.',
  input: z.object({ opening_id: z.uuid().describe('The opening, from open_restricted_records.') }),
  run: async (ctx, i) => { const [o] = await query<TagOpening>(`update tag_opening set ended_at = $3 where id = $1 and agency_id = $2 and user_id = $4 and ended_at is null returning *`, [i.opening_id, ctx.agency.id, now(), ctx.user.id]); if (o) await logAbout(ctx, 'restricted_closed', o, 'Restricted records closed'); return { ok: true }; },
});

defineAction({
  name: 'list_restricted_records', title: 'List opened restricted records', effect: 'read', permission: ['member.view'], description: 'The restricted records of one member that you opened with a reason.',
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member.') }),
  run: async (ctx, i) => {
    byAPerson(); await getRecord(ctx, 'member', i.member_id); if (!openedFor(i.member_id).length) throw forbidden('These records are not open. Open them with a reason first.');
    const out = [];
    for (const def of taggable()) if (ctx.can(`${def.key}.view`) && def.memberFrom !== null) {
      const day = def.dateField ?? 'created_at'; const { records } = await listRecords(ctx, def.key, { filters: [{ field: def.memberFrom ?? 'member_id', op: 'eq', value: i.member_id }, { field: 'sensitive_tags', op: 'is_not_empty' }], sort: [{ field: day, dir: 'desc' }], pageSize: 500 });
      for (const r of records) out.push({ object: def.key, kind: def.label, id: r.id, name: String(r._name ?? def.label), on: (r[day] ?? r.created_at) as string | Date, tags: r.sensitive_tags as string[] });
    }
    await log(ctx, 'view', i.member_id, 'Viewed the list of restricted records', null, true);
    return { records: out.sort((a, b) => new Date(b.on).getTime() - new Date(a.on).getTime()) };
  },
});

// ----- Putting a tag on and taking it off -----
/** Kinds that are about a person before there is a member, and that somebody approved can open by themselves (`object` and `record_id` of open_restricted_records). */
const tagsWithoutMember = (object: string) => ['referral', 'calendar_event', 'lead', 'crm_request'].includes(object);
/** Nobody edits a record of the prior system, and whoever may read one may say that it is sensitive. */
const mayMark = (ctx: Ctx, object: string) => ctx.can(`${object}.${object === 'legacy_record' ? 'view' : 'edit'}`);
const OBJECT = z.string().min(1).describe('The kind of record, such as note, document, episode or conversation.');
async function tell(ctx: Ctx, key: string, words: Said, title: string, link: string): Promise<void> {
  const system = await systemCtxFor(ctx.agency); const to = await officerFor(ctx.agency.id, [ctx.user.id]); if (!to) return;
  await createTask(system, { ...said(words), assignee_id: to, due_date: await nextBusinessDay(ctx), source: 'Compliance', source_key: key }); await notify(system, to, title, 'Open it to see the details.', link);
}

/** Puts tags on a record and on everything that belongs to it, or takes them off. Its earlier entries in the audit trail and the activity are sealed with it. */
export async function setTags(ctx: Ctx, object: string, id: string, tags: string[]): Promise<void> {
  const def = getObject(object)!; const table = tableOf(def); const at = now();
  await openTags('tagging', () => transaction(async (q) => {
    const [row] = await q<Record<string, unknown>>(`select * from ${table} where id = $1 and agency_id = $2 for update`, [id, ctx.agency.id]); if (!row) throw notFound(def.label);
    if (tags.length) {
      await q(`update ${table} set sensitive_tags = $3, updated_at = $4, updated_by = $5 where id = $1 and agency_id = $2`, [id, ctx.agency.id, tags, at, ctx.user.id]);
      await q(`update audit_log set changes = changes where agency_id = $1 and object = $2 and record_id = $3 and sealed_changes is null`, [ctx.agency.id, object, id]);
    } else {
      // The words come back readable: they were opened as the row was read, and are written once more without a tag. What is encrypted on every record stays encrypted.
      const c = sealedColumns(def); const all = [...c.text, ...c.lists, ...c.json]; const always = storedValues(ctx.agency.id, def.fields, Object.fromEntries(def.fields.filter((f) => f.sealed && all.includes(f.key)).map((f) => [f.key, row[f.key]])));
      const values = all.map((k) => (k in always ? always[k] : c.json.includes(k) && row[k] != null ? JSON.stringify(row[k]) : row[k]));
      await q(`update ${table} set sensitive_tags = null, updated_at = $3, updated_by = $4, ${all.map((k, n) => `"${k}" = $${n + 5}`).join(', ')} where id = $1 and agency_id = $2`, [id, ctx.agency.id, at, ctx.user.id, ...values]);
      for (const [child, k] of Object.entries(TAG_CHILDREN)) if (k.parent === table) for (const r of await q<Record<string, unknown>>(`select ctid::text as at, ${[...k.text, ...k.json].map((x) => `"${x}"`).join(', ')} from ${child} where ${k.by} = $1`, [id]))
        await q(`update ${child} set ${[...k.text, ...k.json].map((x, n) => `"${x}" = $${n + 2}`).join(', ')}${child === 'doc_text' ? `, tsv = to_tsvector('simple', left($2, 300000))` : ''} where ctid = $1::tid`, [r.at, ...k.text.map((x) => r[x]), ...k.json.map((x) => (r[x] == null ? null : JSON.stringify(r[x])))]);
    }
    for (const [name, k] of Object.entries(TAG_RECORDS)) {
      const json = [...k.json, ...Object.keys(k.within ?? {})]; const cols = [...k.text, ...json]; const its = `agency_id = $1 and ${k.object} = $2 and ${k.id}::text = $3`; const of = [ctx.agency.id, object, id];
      if (tags.length) await q(`update ${name} set ${k.object} = ${k.object} where ${its}`, of);
      else for (const r of await q<Record<string, unknown>>(`select ctid::text as at, ${cols.map((x) => `"${x}"`).join(', ')} from ${name} where ${its}`, of))
        await q(`update ${name} set ${cols.map((x, n) => `"${x}" = $${n + 2}`).join(', ')} where ctid = $1::tid`, [r.at, ...k.text.map((x) => r[x]), ...json.map((x) => (r[x] == null ? null : JSON.stringify(r[x])))]);
    }
  }));
  if (tags.length && object === 'legacy_record') await openTags('tagging', async () => sealBlobs(ctx.agency.id, (await query<{ sha256: string }>(`select sha256 from o_legacy_record where agency_id = $1 and id = $2 and sha256 is not null`, [ctx.agency.id, id])).map((v) => v.sha256)));
  if (tags.length && object === 'document') await openTags('tagging', async () => sealBlobs(ctx.agency.id, (await query<{ sha256: string }>(`select sha256 from doc_version where agency_id = $1 and document_id = $2 union select sha256 from o_document where agency_id = $1 and id = $2 and sha256 is not null`, [ctx.agency.id, id])).map((v) => v.sha256)));
}

/** Adds tags to a record and to what is inside it, and writes it in the audit trail. The caller decides whether the person may. */
async function addTags(ctx: Ctx, object: string, r: { id: string; [k: string]: unknown }, tags: readonly SensitiveTag[]): Promise<void> {
  const before = (r.sensitive_tags as string[] | null) ?? []; const after = TAG_KEYS.filter((t) => before.includes(t) || tags.includes(t)); if (after.length === before.length) return;
  await tagsFollow(ctx, object, r, after);
  await openTags('tagging', () => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'sensitive_tags', object: object, recordId: r.id, summary: 'Sensitive tags added', changes: { sensitive_tags: { from: before, to: after } }, ip: ctx.ip, userAgent: ctx.userAgent }));
}

/** Conversations linked to a record that is tagged now. One that is not about a member yet could be opened by nobody, so it loses the link and its words about the record instead. */
async function conversationsFollow(ctx: Ctx, object: string, id: string, after: readonly string[]): Promise<void> {
  const linked = await openTags('tagging', () => query<{ id: string; tags: string[] | null; member_id: string | null }>(`select t.id, t.sensitive_tags as tags, t.member_id from o_conversation t where t.agency_id = $1 and exists (select 1 from msg_thread_link l where l.thread_id = t.id and l.object = $2 and l.record_id = $3)`, [ctx.agency.id, object, id]));
  for (const t of linked) {
    if (t.member_id || object === 'lead') { const all = TAG_KEYS.filter((k) => (t.tags ?? []).includes(k) || after.includes(k)); if (all.length > (t.tags ?? []).length) await setTags(ctx, 'conversation', t.id, all); await query(`update msg_thread_link set name = null where thread_id = $1 and object = $2 and record_id = $3`, [t.id, object, id]); continue; }
    await query(`delete from msg_thread_link where thread_id = $1 and object = $2 and record_id = $3`, [t.id, object, id]); await query(`update o_conversation set linked_object = null, linked_id = null, linked_name = null where id = $1 and linked_object = $2 and linked_id = $3`, [t.id, object, id]);
    await query(`update msg_message set body = regexp_replace(body, ' linked this to .*$', ' linked this to a record.') where thread_id = $1 and channel = 'event' and body like '%linked this to %'`, [t.id]);
  }
}

/** What is about the whole member and says nothing of the case stays open. It only loses its link to the case: the request it was signed on and its signed copy are closed by themselves. */
const staysOpen = async (agencyId: string, child: ObjectDef, row: Record<string, unknown>): Promise<boolean> => Boolean(child.aboutMemberOnly?.(row)) && !(await child.tellsRestricted?.(agencyId, row))?.tells;
async function leaveCase(agencyId: string, child: ObjectDef, link: { key: string; ref?: string }, id: string): Promise<boolean> {
  if (!['episode', 'referral', 'lead'].includes(String(link.ref))) return false;
  await query(`update ${tableOf(child)} set "${link.key}" = null where agency_id = $1 and id = $2`, [agencyId, id]); return true;
}

/** Closes a record with these tags, and everything that belongs to it. Also for a record that got its tag as it was saved, such as a referral moved to a program with one. */
export async function tagsFollow(ctx: Ctx, object: string, r: { id: string }, after: readonly string[]): Promise<void> {
  await setTags(ctx, object, r.id, [...after]);
  // What is already inside a tagged case or record gets the tag as well.
  // Only what is newly made from a conversation takes its tag; a case that exists already is not closed because somebody tagged a conversation.
  if (object !== 'conversation') for (const child of taggable()) for (const f of child.fields) if (f.type === 'lookup' && f.ref === object && !f.custom && !child.noTagsFrom?.includes(f.key)) {
    const inside = await openTags('tagging', () => query<{ id: string; tags: string[] | null }>(`select *, sensitive_tags as tags from ${tableOf(child)} where agency_id = $1 and "${f.key}" = $2 and deleted_at is null and not coalesce(sensitive_tags, '{}') @> $3`, [ctx.agency.id, r.id, after]));
    for (const x of inside) if (!x.tags && await staysOpen(ctx.agency.id, child, x)) await leaveCase(ctx.agency.id, child, f, x.id); else await setTags(ctx, child.key, x.id, TAG_KEYS.filter((t) => (x.tags ?? []).includes(t) || after.includes(t)));
  }
  // So do the files that hang on it, and the tasks about it lose their words.
  const files = object === 'document' ? [] : await openTags('tagging', () => query<{ id: string; tags: string[] | null }>(`select d.id, d.sensitive_tags as tags from o_document d where d.agency_id = $1 and not coalesce(d.sensitive_tags, '{}') @> $4 and exists (select 1 from doc_link l where l.document_id = d.id and l.object = $2 and l.record_id = $3)`, [ctx.agency.id, object, r.id, after]));
  for (const f of files) await setTags(ctx, 'document', f.id, TAG_KEYS.filter((t) => (f.tags ?? []).includes(t) || after.includes(t)));
  if (object !== 'conversation') await conversationsFollow(ctx, object, r.id, after);
  if (object === 'referral' || object === 'lead') { const { arrived, quietTasks } = await import('../intake/restricted.js'); await quietTasks(ctx, object, r.id); await openTags('arrival', async () => arrived(ctx, object, await getRecord(ctx, object, r.id, { system: true }))); }
  if (object === 'episode') await (await import('../tasks/sensitive.js')).placeTasks(await systemCtx(ctx.agency.id));
}

/** A consent that closes takes its signed copy and the request it was signed on with it: they hold the same words. */
onRecordEvent(async ({ ctx, object, record }) => {
  const tags = (record.sensitive_tags as string[] | null | undefined) ?? []; if (object !== 'consent' || !tags.length) return;
  for (const [child, id] of [['document', record.document_id], ['signature_request', record.signature_request_id]] as const) if (typeof id === 'string') {
    const [r] = await query<{ tags: string[] | null }>(`select sensitive_tags as tags from ${tableOf(getObject(child)!)} where agency_id = $1 and id = $2`, [ctx.agency.id, id]); const all = TAG_KEYS.filter((t) => r?.tags?.includes(t) || tags.includes(t));
    if (r && all.length > (r.tags ?? []).length) await tagsFollow(ctx, child, { id }, all);
  }
});

/** Records that belong to a tagged one and do not have its tags yet: written before their type could carry any. They get them at start-up, and find nothing to do from then on. */
export async function tagsCatchUp(): Promise<number> {
  const agencies = await query<{ id: string }>(`select distinct a.id from agency a join o_episode e on e.agency_id = a.id where e.sensitive_tags is not null union select distinct agency_id from o_program where record_tag is not null union select distinct agency_id from o_referral where sensitive_tags is not null union select distinct agency_id from o_lead where sensitive_tags is not null`); let done = 0;
  for (const a of agencies) await inAgency(a.id, () => openTags('inherit', async () => {
    const ctx = await systemCtx(a.id);
    // What gets a tag passes it on, so it is asked again until nothing is left.
    for (let round = 0; round < 5; round += 1) {
      let found = 0;
      for (const child of taggable()) {
        const parents = child.fields.filter((f) => f.type === 'lookup' && !f.custom && f.ref && f.ref !== 'conversation' && !child.noTagsFrom?.includes(f.key) && taggable().some((p) => p.key === f.ref)); const program = child.fields.some((f) => f.key === 'program_id' && !f.custom);
        for (const f of parents) for (const x of await query<Record<string, unknown> & { id: string; sensitive_tags: string[] | null; wanted: string[] }>(`select t.*, p.sensitive_tags as wanted from ${tableOf(child)} t join ${tableOf(f.ref!)} p on p.id = t."${f.key}" where t.agency_id = $1 and t.deleted_at is null and p.sensitive_tags is not null and not coalesce(t.sensitive_tags, '{}') @> p.sensitive_tags`, [a.id])) {
          if (!x.sensitive_tags && await staysOpen(a.id, child, x)) { if (!await leaveCase(a.id, child, f, x.id)) continue; } else await setTags(ctx, child.key, x.id, TAG_KEYS.filter((t) => x.sensitive_tags?.includes(t) || x.wanted.includes(t))); found += 1;
        }
        if (program) for (const x of await query<{ id: string; tags: string[] | null; tag: string }>(`select t.id, t.sensitive_tags as tags, p.record_tag as tag from ${tableOf(child)} t join o_program p on p.id = t.program_id where t.agency_id = $1 and t.deleted_at is null and p.record_tag is not null and not coalesce(t.sensitive_tags, '{}') @> array[p.record_tag]`, [a.id])) { await setTags(ctx, child.key, x.id, TAG_KEYS.filter((t) => x.tags?.includes(t) || x.tag === t)); found += 1; }
      }
      // A consent on file that names a program with a tag closes with that tag, whichever case it was made in.
      for (const child of taggable()) if (child.tellsRestricted) for (const x of await query<Record<string, unknown> & { id: string; sensitive_tags: string[] | null }>(`select t.* from ${tableOf(child)} t where t.agency_id = $1 and t.deleted_at is null and exists (select 1 from o_program p where p.agency_id = $1 and p.record_tag is not null and p.deleted_at is null and not coalesce(t.sensitive_tags, '{}') @> array[p.record_tag])`, [a.id])) {
        const more = (await child.tellsRestricted(a.id, x)).tags.filter((t) => !x.sensitive_tags?.includes(t)); if (more.length) { await setTags(ctx, child.key, x.id, TAG_KEYS.filter((t) => x.sensitive_tags?.includes(t) || more.includes(t))); found += 1; }
      }
      done += found; if (!found) break;
    }
  }));
  const { priorTagsCatchUp } = await import('../migration/prior-tags.js'); return done + await priorTagsCatchUp();
}

defineAction({
  name: 'get_tag_choices', title: 'See which sensitive tags you can add', effect: 'read', permission: ['member.view'], description: 'The sensitive tags there are, and which of them you are approved for.', input: z.object({}),
  run: async (ctx) => { const may = await approvedTags(ctx); return { ready: tagKeyReady(), tags: (await inUse(ctx)).map((key) => ({ key, label: SENSITIVE_TAGS[key], approved: may.includes(key) })) }; },
});

defineAction({
  name: 'add_sensitive_tags', title: 'Add sensitive tags', effect: 'change', permission: ['member.view'],
  description: 'Marks a record as sensitive. From then on only people approved for all its tags can open it, with a reason. Taking a tag off needs the privacy officer.',
  input: z.object({ object: OBJECT, record_id: z.uuid().describe('The record.'), tags: z.array(TAG).min(1, 'Choose at least one tag.').describe('The tags to add.') }),
  run: async (ctx, i) => {
    byAPerson(); const def = getObject(i.object); if (!def?.fields.some((f) => f.key === 'sensitive_tags')) throw badRequest('This kind of record cannot have sensitive tags.');
    if (!tagKeyReady()) throw conflict('Sensitive tags are not set up on this server yet. Mark the record as restricted.');
    const r = await getRecord(ctx, i.object, i.record_id); if (!mayMark(ctx, i.object)) throw forbidden(); if (!r.member_id && !tagsWithoutMember(i.object)) throw badRequest('Choose the member of this record first. Sensitive tags are about a member.');
    const may = await approvedTags(ctx); const not = i.tags.filter((t) => !may.includes(t)); if (not.length) throw forbidden(`You are not approved for ${words(not)}. Ask the privacy officer to add it.`);
    await addTags(ctx, i.object, r, i.tags); await query(`update tag_request set decided_at = $4, decided_by = $5 where agency_id = $1 and object = $2 and record_id = $3 and decided_at is null`, [ctx.agency.id, i.object, r.id, now(), ctx.user.id]);
    return { ok: true };
  },
});

defineAction({
  name: 'ask_for_sensitive_tag', title: 'Ask for a sensitive tag', effect: 'change', permission: ['member.view'], description: 'Asks the privacy officer to add a sensitive tag to a record. The record is restricted at once.',
  input: z.object({ object: OBJECT, record_id: z.uuid().describe('The record.'), reason: z.string({ error: 'Reason is required.' }).trim().min(5, 'Reason is required.').max(500).describe('Why the record is sensitive.') }),
  run: async (ctx, i) => {
    byAPerson(); const def = getObject(i.object); const mark = def?.restrictedField ?? (def?.fields.some((f) => f.key === 'sensitive') ? 'sensitive' : null); if (!def?.fields.some((f) => f.key === 'sensitive_tags') || !mark) throw badRequest('This kind of record cannot have sensitive tags.');
    const r = await getRecord(ctx, i.object, i.record_id); if (!mayMark(ctx, i.object)) throw forbidden(); await query(`update ${tableOf(def)} set "${mark}" = true, updated_at = $3 where id = $1 and agency_id = $2`, [r.id, ctx.agency.id, now()]);
    await query(`insert into tag_request (agency_id, object, record_id, member_id, asked_by, asked_by_name, reason, asked_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`, [ctx.agency.id, i.object, r.id, r.member_id ?? null, ctx.user.id, ctx.user.name, i.reason, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: i.object, recordId: r.id, summary: 'Restricted, and the privacy officer asked to add a sensitive tag', ip: ctx.ip, userAgent: ctx.userAgent });
    await tell(ctx, `sensitive_tag:${r.id}:decide`, [`Decide on a sensitive tag asked for by ${ctx.user.name}`, 'Decide on a sensitive tag'], `${ctx.user.name} asks for a sensitive tag`, '/compliance?tab=restricted-access&view=tags'); return { ok: true };
  },
});

defineAction({
  name: 'remove_sensitive_tags', title: 'Remove sensitive tags', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'Takes sensitive tags off a record, with a reason. Only for the privacy officer. The record stays restricted.',
  input: z.object({ object: OBJECT, record_id: z.uuid().describe('The record.'), tags: z.array(TAG).min(1, 'Choose at least one tag.').describe('The tags to take off.'), reason: z.string({ error: 'Reason is required.' }).trim().min(5, 'Reason is required.').max(500).describe('Why the tag is wrong.') }),
  run: async (ctx, i) => {
    byAPerson(); const r = await getRecord(ctx, i.object, i.record_id); const before = (r.sensitive_tags as string[] | null) ?? []; const after = before.filter((t) => !i.tags.includes(t as SensitiveTag)); if (after.length === before.length) throw badRequest('The record does not have this tag.');
    await openTags('tagging', () => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'sensitive_tags', object: i.object, recordId: r.id, summary: 'Sensitive tags removed', reason: i.reason, changes: { sensitive_tags: { from: before, to: after } }, ip: ctx.ip, userAgent: ctx.userAgent }));
    await setTags(ctx, i.object, r.id, after); return { ok: true };
  },
});

// ----- Approvals -----
/** The starting table of the research (PLAT-049), as proposals until the privacy officer decides. A tag that the source does not name stays open and is shown as a note.
 *  Data, so that the full table can be put in without other changes. */
export const PROPOSED: Array<{ role: string; tags: SensitiveTag[]; note?: string }> = [
  { role: 'clinician', tags: ['sensitive_service', 'abortion', 'minor_consent', 'hiv', 'mental_health'], note: 'Proposed: every tag except substance use treatment, which the staff of that program are approved for by name.' }, { role: 'care_manager', tags: ['mental_health'] }, { role: 'billing_specialist', tags: [], note: 'Proposed: none.' }, { role: 'agency_admin', tags: [], note: 'Proposed: none.' },
];
registerDdl(`create table if not exists tag_request (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, object text not null, record_id uuid not null, member_id uuid, asked_by text not null, asked_by_name text not null, reason text not null, asked_at timestamptz not null, decided_at timestamptz, decided_by text)`, `alter table tag_request add column if not exists note text`,
  `create unique index if not exists tag_request_open on tag_request (agency_id, object, record_id) where decided_at is null`);

defineAction({
  name: 'list_tag_approvals', title: 'List who may open sensitive records', effect: 'read', permission: ['privacy.grant_sensitive'], duty: true, description: 'For each sensitive tag, the roles and people the privacy officer approved, and what is proposed.',
  input: z.object({}),
  run: async (ctx) => {
    const shown = await inUse(ctx); const [roles, rows, people] = await Promise.all([
      query<{ id: string; key: string; name: string }>(`select id, key, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]),
      query<{ tag: string; role_id: string | null; user_id: string | null; approved: boolean; note: string | null; decided_by_name: string; decided_at: Date; ends_on: string | null }>(`select tag, role_id, user_id, approved, note, decided_by_name, decided_at, ends_on::text as ends_on from tag_approval where agency_id = $1 and ended_at is null`, [ctx.agency.id]),
      query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and (m.status = 'active' or exists (select 1 from tag_approval t where t.agency_id = $1 and t.user_id = u.id and t.ended_at is null)) order by u.name`, [ctx.agency.id])]);
    const line = (of: { role_id?: string; user_id?: string }, proposed?: (typeof PROPOSED)[number]) => Object.fromEntries(shown.map((t) => { const r = rows.find((x) => x.tag === t && (of.role_id ? x.role_id === of.role_id : x.user_id === of.user_id)); return [t, r ? { state: r.approved ? 'approved' : 'refused', by: r.decided_by_name, at: r.decided_at, note: r.note, ends_on: r.ends_on } : { state: proposed?.tags.includes(t) ? 'proposed' : 'none' }]; }));
    return {
      ai: (await allowedForAi(ctx.agency.id)).filter((a) => shown.includes(a.tag)),
      ready: tagKeyReady(), part2: shown.includes('part2'), tags: shown.map((key) => ({ key, label: SENSITIVE_TAGS[key] })), idle_minutes: IDLE_MINUTES, most_hours: MOST_HOURS, staff: people,
      roles: roles.map((r) => { const p = PROPOSED.find((x) => x.role === r.key); return { id: r.id, name: r.name, note: p?.note ?? null, tags: line({ role_id: r.id }, p) }; }),
      requests: await Promise.all((await query<{ id: string; object: string; member_id: string | null; asked_by_name: string; asked_at: Date; reason: string }>(`select id, object, member_id, asked_by_name, asked_at, reason from tag_request where agency_id = $1 and decided_at is null order by asked_at`, [ctx.agency.id])).map(async (r) => ({
        id: r.id, kind: getObject(r.object)?.label ?? 'Record', member_name: r.member_id ? (await getRecord(ctx, 'member', r.member_id).catch(ifMissing(null)))?._name ?? null : null, asked_by_name: r.asked_by_name, asked_at: r.asked_at, reason: r.reason }))),
      people: people.filter((u) => rows.some((r) => r.user_id === u.id)).map((u) => ({ id: u.id, name: u.name, tags: line({ user_id: u.id }) })),
    };
  },
});

defineAction({
  name: 'decide_tag_approval', title: 'Decide who may open a sensitive tag', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'Approves or ends the access of a role or of one person to one sensitive tag. Nobody decides about themselves.',
  input: z.object({ tag: TAG.describe('The tag.'), role_id: z.uuid().nullish().describe('The role, or leave out.'), user_id: z.string().max(100).nullish().describe('The staff member, or leave out.'), approved: z.boolean().nullable().describe('True: may open it. False: may not, whatever the role says. Empty: no decision of its own.'), ends_on: z.iso.date().nullish().describe('The last day of an approval, or leave out when it has no end.'), note: z.string().trim().max(500).nullish().describe('Comments.') }),
  run: async (ctx, i) => {
    byAPerson(); if (i.ends_on && i.approved !== true) throw fieldError('ends_on', 'Only approvals can have an end date.'); if (i.ends_on && i.ends_on < agencyToday(ctx)) throw fieldError('ends_on', 'End date: choose today or a later day.');
    if (i.tag === 'part2' && i.approved && !(await inUse(ctx)).includes('part2')) throw conflict(PART2_OFF); if (Boolean(i.role_id) === Boolean(i.user_id)) throw badRequest('Choose a role or a staff member.'); if (i.user_id === ctx.user.id) throw forbidden('Someone else must decide your own access.');
    // Their own role is their own access too. Only where nobody else can decide does one person do both, and the audit trail says so.
    const alone = heldIds(ctx).includes(i.role_id ?? '') && i.approved === true ? !(await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id <> $2 and m.status = 'active' and ('privacy.grant_sensitive' = any(held_permissions(m.agency_id, m.user_id)) or '*' = any(held_permissions(m.agency_id, m.user_id))) limit 1`, [ctx.agency.id, ctx.user.id])).length : false;
    if (heldIds(ctx).includes(i.role_id ?? '') && i.approved === true && !alone) throw forbidden('This is your own role. Another person who may approve access decides about it.');
    const [who] = i.role_id ? await query<{ name: string }>(`select name from role where id = $1 and agency_id = $2`, [i.role_id, ctx.agency.id]) : await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.user_id = $1 and m.agency_id = $2`, [i.user_id, ctx.agency.id]);
    if (!who) throw notFound(i.role_id ? 'Role' : 'Staff member'); const at = now();
    if (i.approved && (await query(i.role_id ? `select 1 from role r where r.id = $1 and r.agency_id = $2 and ${TRAINEE_SQL}` : `select 1 from membership m join role r on r.id = m.role_id where m.user_id = $1 and m.agency_id = $2 and ${TRAINEE_SQL}`, [i.role_id ?? i.user_id, ctx.agency.id])).length) throw conflict('A trainee is given access by their supervisor, for one member at a time.');
    const [had] = await query<{ approved: boolean; ends_on: string | null }>(`update tag_approval set ended_at = $4 where agency_id = $1 and tag = $2 and coalesce(role_id::text, user_id) = $3 and ended_at is null returning approved, ends_on::text as ends_on`, [ctx.agency.id, i.tag, i.role_id ?? i.user_id, at]);
    if (i.approved !== null) await query(`insert into tag_approval (agency_id, tag, role_id, user_id, approved, note, decided_by, decided_by_name, decided_at, ends_on) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [ctx.agency.id, i.tag, i.role_id ?? null, i.user_id ?? null, i.approved, i.note ?? null, ctx.user.id, ctx.user.name, at, i.ends_on ?? null]);
    const say = (v: boolean | null | undefined, until?: string | null) => (v === true ? `Approved${until ? ` through ${until}` : ''}` : v === false ? 'Not approved' : 'No decision');
    await log(ctx, 'security', null, `Access to the tag ${SENSITIVE_TAGS[i.tag]} for ${who.name}${alone ? ', their own role: no one else could decide' : ''}`, i.note, false, { access: { from: say(had?.approved ?? null, had?.ends_on), to: say(i.approved, i.ends_on) } }); await (await import('../intake/restricted.js')).placeWaiting(ctx.agency); return { ok: true };
  },
});

defineAction({
  name: 'decide_ai_for_tag', title: 'Decide whether AI may read a sensitive tag', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'Allows or ends AI help on notes and conversations with one sensitive tag, for approved staff who opened the record with a reason. Off for every tag until it is allowed here. The assistant never reads them.',
  input: z.object({ tag: TAG.describe('The tag.'), allowed: z.boolean().describe('True: AI may read an opened record with this tag.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Reason for the decision.'), lawyer: z.string().trim().max(160).nullish().describe('For substance use treatment records: the attorney who confirmed it.') }),
  run: async (ctx, i) => {
    byAPerson(); if (i.tag === 'part2' && i.allowed && !(await inUse(ctx)).includes('part2')) throw conflict(PART2_OFF); if (i.tag === 'part2' && i.allowed && !i.lawyer) throw fieldError('lawyer', 'Confirming attorney is required.');
    if (!(i.allowed ? await allowForAi(ctx, i.tag, i.reason, i.lawyer ?? null) : await endForAi(ctx, i.tag, i.reason))) throw conflict(i.allowed ? 'AI is already allowed for this tag.' : 'AI is already off for this tag.');
    await log(ctx, 'security', null, `AI on records with the tag ${SENSITIVE_TAGS[i.tag]} ${i.allowed ? 'allowed' : 'turned off'}`, i.reason, false, { ai: { from: i.allowed ? 'Off' : 'Allowed', to: i.allowed ? 'Allowed' : 'Off' } }); return { ok: true };
  },
});

defineAction({
  name: 'decide_tag_request', title: 'Decide on a sensitive tag asked for', effect: 'change', permission: ['privacy.grant_sensitive'], description: 'Adds sensitive tags to the record a staff member asked about, or closes the request without one. The record stays restricted.',
  input: z.object({ request_id: z.uuid().describe('The request, from list_tag_approvals.'), tags: z.array(TAG).describe('The tags to add, or none.'), note: z.string().trim().max(500).nullish().describe('Comments. Required without a tag.') }),
  run: async (ctx, i) => {
    byAPerson(); if (i.tags.includes('part2') && !(await inUse(ctx)).includes('part2')) throw conflict(PART2_OFF); if (!i.tags.length && !i.note) throw fieldError('note', 'Comments are required.'); if (i.tags.length && !tagKeyReady()) throw conflict('Sensitive tags are not set up on this server yet.');
    const [r] = await query<{ id: string; object: string; record_id: string; asked_by: string }>(`select id, object, record_id, asked_by from tag_request where id = $1 and agency_id = $2 and decided_at is null`, [i.request_id, ctx.agency.id]); if (!r) throw conflict('This request was already decided.');
    // The officer decides about the tag without opening the record: whether they may read it is another question.
    if (i.tags.length) await addTags(ctx, r.object, await openTags('tagging', () => getRecord(ctx, r.object, r.record_id, { system: true })), i.tags);
    await query(`update tag_request set decided_at = $2, decided_by = $3, note = $4 where id = $1`, [r.id, now(), ctx.user.id, i.note ?? null]); const system = await systemCtxFor(ctx.agency); await closeTask(system, `sensitive_tag:${r.record_id}:decide`);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: r.object, recordId: r.record_id, summary: i.tags.length ? 'Request for a sensitive tag: added' : 'Request for a sensitive tag: no tag', reason: i.note ?? null, ip: ctx.ip, userAgent: ctx.userAgent });
    if (r.asked_by !== ctx.user.id) await notify(system, r.asked_by, 'The privacy officer decided on the sensitive tag you asked for', i.tags.length ? 'Tags were added. Only approved people can open the record now.' : 'No tag was added. The record stays restricted.'); return { ok: true };
  },
});

/** Ends the approvals whose last day has passed and tells the people they were for (PLAT-048). `approvedTags` stops counting them by itself at the end of the day. */
export async function endApprovals(agencyId: string, today: string): Promise<number> {
  const done = await query<{ tag: SensitiveTag; role_id: string | null; user_id: string | null; ends_on: string; decided_by: string; name: string | null }>(`update tag_approval t set ended_at = $3 where t.agency_id = $1 and t.ended_at is null and t.ends_on < $2::date
    returning t.tag, t.role_id, t.user_id, t.ends_on::text as ends_on, t.decided_by, coalesce((select name from role where id = t.role_id), (select name from "user" where id = t.user_id)) as name`, [agencyId, today, now()]);
  const system = await systemCtx(agencyId); if (!done.length) { await (await import('../tasks/sensitive.js')).placeTasks(system); return 0; } await (await import('../intake/restricted.js')).placeWaiting(system.agency);
  for (const d of done) await audit({ agencyId, userId: null, userName: null, action: 'security', object: 'agency', recordId: agencyId, summary: `Access to the tag ${SENSITIVE_TAGS[d.tag]} for ${d.name ?? 'a former staff member'} ended on its end date`, changes: { access: { from: `Approved through ${d.ends_on}`, to: 'No decision' } } });
  const people = await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and (user_id = any($2::text[]) or role_id = any($3::uuid[]))`, [agencyId, done.map((d) => d.user_id).filter(Boolean), done.map((d) => d.role_id).filter(Boolean)]);
  // Neutral: which tag it was is read on the page, not in a notice.
  for (const p of people) await notify(system, p.user_id, 'Your access to some restricted records ended', 'Its end date has passed. Ask the privacy officer if you still need it.');
  const officer = await officerFor(agencyId); if (officer) await notify(system, officer, 'An approval for sensitive records ended', 'Its end date has passed. Open the list to approve it again.', '/compliance?tab=restricted-access&view=tags');
  return done.length;
}
