import { matchKey } from '../db/tags.js';
import { storedValues } from '../platform/sealed-fields.js';
import { sealedJson } from '../platform/sealed-tables.js';
import { fieldError } from '../platform/actions.js';
// Relationship management beyond plain records: finding and merging duplicates (with undo),
// turning a lead into a member and referral or into a partner organization, keeping "last contact"
// current from the timeline, and public lead capture forms.
import { mayMergeMembers } from '../modules/members/steward.js';
import { openTags } from '../db/scope.js';
import { dayIn, zoneOf } from '../lib/agency-date.js';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, transaction } from '../db/client.js';
import { enterAgency } from '../db/scope.js';
import { now } from '../lib/clock.js';
import { assertCan, requireMember, type Ctx } from '../lib/context.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { registerDdl, tableOf } from '../platform/ddl.js';
import { agencyPicklists, getRecord, nameExpr, normalizePhone, updateRecord, visibleIds } from '../platform/engine.js';
import { allObjects, getObject } from '../platform/registry.js';
import { readImage } from '../modules/cards/ocr.js';
import { refreshScore } from '../modules/crm/scoring.js';
import { readPerson } from '../modules/crm/business-card.js';
import { notSameAs } from '../modules/duplicates/pairs.js';
import { convertInput, convertLead } from '../modules/crm/convert.js';
import { assertClean, checkFileType, discard, receive } from '../modules/documents/storage.js';
import { formConfig, listForms, saveForm, showForm, submitForm, tryForm } from '../modules/crm/forms.js';

registerDdl(
  `create table if not exists merge_log (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, object text not null, master_id uuid not null, duplicate_id uuid not null,
     master_before jsonb not null, repointed jsonb not null, merged_by text, merged_at timestamptz not null, undone_at timestamptz, undone_by text)`,
  `create index if not exists merge_log_idx on merge_log (agency_id, object, master_id)`,
);

/** Which fields identify the same real-world thing, per record type. */
const MATCH_RULES: Record<string, { exact: string[][]; fuzzyName?: string[]; phones?: string[]; emails?: string[] }> = {
  member: { exact: [['cin'], ['mbi'], ['ssn'], ['plan_member_id']], fuzzyName: ['first_name', 'last_name'], phones: ['phone', 'phone_alt'], emails: ['email'] },
  lead: { exact: [['cin'], ['plan_member_id']], fuzzyName: ['first_name', 'last_name'], phones: ['phone'], emails: ['email'] },
  contact: { exact: [], fuzzyName: ['first_name', 'last_name'], phones: ['phone', 'mobile'], emails: ['email'] },
  organization: { exact: [['npi'], ['tax_id']], fuzzyName: ['name'], phones: ['phone'], emails: ['email'] },
  payer: { exact: [['payer_id']], fuzzyName: ['name'] },
  resource: { exact: [], fuzzyName: ['name'], phones: ['phone'], emails: ['email'] },
};

export interface DuplicateCandidate { id: string; name: string; reasons: string[]; score: number }

/** Possible duplicates of a set of values. Never merges anything by itself: a person decides. */
export async function findDuplicates(ctx: Ctx, objectKey: string, values: Record<string, unknown>, excludeId?: string): Promise<DuplicateCandidate[]> {
  const rules = MATCH_RULES[objectKey];
  const def = getObject(objectKey);
  if (!rules || !def) return [];
  const table = tableOf(def);
  const found = new Map<string, DuplicateCandidate>();
  const add = (rows: Array<{ id: string; name: string | null }>, reason: string, score: number) => {
    for (const row of rows) {
      if (row.id === excludeId) continue;
      const current = found.get(row.id) ?? { id: row.id, name: row.name ?? 'Untitled', reasons: [], score: 0 };
      if (!current.reasons.includes(reason)) current.reasons.push(reason);
      current.score = Math.min(100, current.score + score);
      found.set(row.id, current);
    }
  };
  const label = (key: string) => def.fields.find((f) => f.key === key)?.label ?? key;
  const base = `select t.id, ${nameExpr(def)} as name from ${table} t where t.agency_id = $1 and t.deleted_at is null`;

  for (const keys of rules.exact) {
    if (keys.some((k) => !values[k])) continue;
    const sealed = (k: string) => def.fields.some((f) => f.key === k && f.sealed);
    const conditions = keys.map((k, i) => (sealed(k) ? `t."${k}__match" = $${i + 2}` : `upper(t."${k}") = upper($${i + 2})`));
    add(await query(`${base} and ${conditions.join(' and ')} limit 10`, [ctx.agency.id, ...keys.map((k) => (sealed(k) ? matchKey(ctx.agency.id, k, String(values[k])) : String(values[k])))]), `Same ${keys.map(label).join(' and ')}`, objectKey === 'payer' ? 35 : 90);
  }
  const email = (rules.emails ?? []).map((k) => values[k]).find(Boolean);
  if (email) {
    const columns = (rules.emails ?? []).map((k) => `lower(t."${k}") = lower($2)`).join(' or ');
    add(await query(`${base} and (${columns}) limit 10`, [ctx.agency.id, String(email)]), 'Same email', 60);
  }
  // Colleagues share an office line: at work a phone number only counts together with a name or an email.
  for (const key of rules.phones ?? []) {
    const phone = values[key] ? normalizePhone(String(values[key])) : null;
    if (!phone) continue;
    const columns = (rules.phones ?? []).map((k) => `t."${k}" = $2`).join(' or ');
    add(await query(`${base} and (${columns}) limit 10`, [ctx.agency.id, phone]), 'Same phone number', objectKey === 'contact' || objectKey === 'organization' ? 30 : 45);
  }
  if (rules.fuzzyName && rules.fuzzyName.every((k) => values[k])) {
    const nameValue = rules.fuzzyName.map((k) => String(values[k])).join(' ');
    const expr = rules.fuzzyName.map((k) => `coalesce(t."${k}", '')`).join(` || ' ' || `);
    const dob = objectKey === 'member' || objectKey === 'lead' ? values.date_of_birth : null;
    const rows = await query<{ id: string; name: string | null; sim: number; same_dob: boolean }>(
      `select t.id, ${nameExpr(def)} as name, similarity(lower(${expr}), lower($2)) as sim, ${dob ? `t.date_of_birth = $3::date` : 'false'} as same_dob
         from ${table} t where t.agency_id = $1 and t.deleted_at is null and similarity(lower(${expr}), lower($2)) > 0.45 order by sim desc limit 10`,
      dob ? [ctx.agency.id, nameValue, String(dob).slice(0, 10)] : [ctx.agency.id, nameValue],
    );
    const nameOnlyScore = objectKey === 'organization' || objectKey === 'payer' ? 70 : 40;
    for (const row of rows) {
      if (row.same_dob) add([row], row.sim > 0.85 ? 'Same name and date of birth' : 'Similar name and same date of birth', row.sim > 0.85 ? 85 : 70);
      else if (row.sim > 0.8) add([row], 'Same or very similar name', nameOnlyScore);
      // One payer ID can stand for several plans (a clearinghouse, a county's plans), so it only counts together with a name that is alike.
      else if (objectKey === 'payer' && found.has(row.id)) add([row], 'Similar name', 40);
    }
  }
  // The ID on a plan card may stand on the coverage only.
  if (objectKey === 'member' && values.plan_member_id) {
    add(await query(`${base} and exists (select 1 from o_coverage c where c.agency_id = t.agency_id and c.member_id = t.id and c.deleted_at is null and c.member_number_text__match = $2) limit 10`, [ctx.agency.id, matchKey(ctx.agency.id, 'member_number_text', String(values.plan_member_id))]), `Same ${label('plan_member_id')}`, 90);
  }
  // A name the person had before counts too: the same date of birth with that name in the other record's former names.
  if (objectKey === 'member' && values.last_name && values.date_of_birth) {
    add(await query(`${base} and t.date_of_birth = $2::date and strpos(lower(coalesce(t.former_names, '')), lower($3)) > 0 limit 10`, [ctx.agency.id, String(values.date_of_birth).slice(0, 10), String(values.last_name)]), 'Former name and same date of birth', 70);
  }
  // The parent and the branches of an organization often carry its name and phone number: they are known, not doubles.
  if (objectKey === 'organization' && found.size && (excludeId || values.parent_id)) {
    const parent = values.parent_id ? String(values.parent_id) : null;
    for (const r of await query<{ id: string }>(`select id from o_organization where agency_id = $1 and id = any($2::uuid[]) and (parent_id = $3 or id = $4 or parent_id = $4)`, [ctx.agency.id, [...found.keys()], excludeId ?? null, parent])) found.delete(r.id);
  }
  return [...found.values()].filter((c) => c.score >= 40).sort((a, b) => b.score - a.score).slice(0, 10);
}

/** What the person may open, and how many matches they may not. A hidden match is counted, never named. */
export async function duplicatesFor(ctx: Ctx, objectKey: string, values: Record<string, unknown>, excludeId?: string) {
  const all = await findDuplicates(ctx, objectKey, values, excludeId); const seen = await visibleIds(ctx, objectKey, all.map((c) => c.id)); const candidates = all.filter((c) => seen.has(c.id));
  return { candidates, hidden: all.length - candidates.length };
}

/** Facts that say who somebody is: the same ID, or the name with the date of birth. A name, a phone number or an email alone only makes two people alike. */
export const identifies = (reasons: string[]): boolean => reasons.some((r) => /date of birth$/.test(r) || (/^Same /.test(r) && !/name|phone|email/i.test(r)));

/** Members on file who may be this person, for matching a referral, a card or an outside record. One outside the caseload is among them only when the facts already identify them: the same ID, or the name with the date of birth.
 *  A name or a phone number alone would tell who else is a member here. `open` says which of them the person may open. */
export async function memberCandidates(ctx: Ctx, values: Record<string, unknown>): Promise<Array<DuplicateCandidate & { open: boolean }>> {
  const all = await findDuplicates(ctx, 'member', values); const seen = await visibleIds(ctx, 'member', all.map((c) => c.id));
  return all.map((c) => ({ ...c, open: seen.has(c.id) })).filter((c) => c.open || identifies(c.reasons));
}

/** Every lookup field anywhere that can point at a record of this type. */
function referencesTo(objectKey: string): Array<{ table: string; field: string }> {
  return allObjects().flatMap((o) => o.fields.filter((f) => f.type === 'lookup' && f.ref === objectKey).map((f) => ({ table: tableOf(o), field: f.key })));
}

/** Tables beside the record types that name a record: by `member_id`, or by the pair `object` and `record_id`. Read from the database, so a new one is not forgotten. */
async function linkedTables(objectKey: string): Promise<Array<{ table: string; field: string; id: string; byObject: boolean }>> {
  const own = new Set([...allObjects().map((o) => tableOf(o)), 'activity', 'attachment', 'activity_link', 'member_group_item', 'crm_campaign_person', 'audit_log', 'merge_log', 'duplicate_decision']);
  const columns = await query<{ table: string; names: string[] }>(
    `select c.table_name as table, array_agg(c.column_name::text) as names from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = current_schema() and c.column_name in ('id', 'agency_id', 'member_id', 'object', 'record_id', 'document_id') group by c.table_name`);
  return columns.flatMap((t): Array<{ table: string; field: string; id: string; byObject: boolean }> => {
    if (own.has(t.table) || !t.names.includes('agency_id')) return [];
    const key = t.names.includes('id') ? 'id' : t.table === 'doc_link' ? 'document_id' : null;
    if (!key) return [];
    if (objectKey === 'member' && t.names.includes('member_id')) return [{ table: t.table, field: 'member_id', id: key, byObject: false }];
    return t.names.includes('object') && t.names.includes('record_id') && !t.names.includes('member_id') ? [{ table: t.table, field: 'record_id', id: key, byObject: true }] : [];
  });
}

export async function crmRoutes(app: FastifyInstance) {
  app.post('/api/duplicates/check', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ object: z.string(), values: z.record(z.string(), z.unknown()), excludeId: z.string().uuid().optional() }).parse(request.body);
    if (!ctx.can(`${body.object}.view`)) throw forbidden();
    // How many matches stay closed to this person is not told either: that someone is on file is already an answer.
    const all = await findDuplicates(ctx, body.object, body.values, body.excludeId); const seen = await visibleIds(ctx, body.object, all.map((c) => c.id));
    // A match the person may not open is never named. When its facts already identify the person, they are sent to a supervisor (MEMB-113).
    return { candidates: all.filter((c) => seen.has(c.id)), askSupervisor: body.object === 'member' && all.some((c) => !seen.has(c.id) && identifies(c.reasons)) };
  });

  app.get<{ Params: { object: string; id: string } }>('/api/o/:object/:id/duplicates', async (request) => {
    const ctx = await requireMember(request);
    if (!MATCH_RULES[request.params.object]) return { supported: false, candidates: [], merges: [] };
    const def = getObject(request.params.object)!;
    await getRecord(ctx, def.key, request.params.id);
    const [raw] = await query<Record<string, unknown>>(`select * from ${tableOf(def)} where id = $1 and agency_id = $2 and deleted_at is null`, [request.params.id, ctx.agency.id]);
    if (!raw) throw notFound(def.label);
    const merges = await query(
      `select m.id, m.duplicate_id, m.merged_at, u.name as merged_by from merge_log m left join "user" u on u.id = m.merged_by where m.agency_id = $1 and m.object = $2 and m.master_id = $3 and m.undone_at is null order by m.merged_at desc`,
      [ctx.agency.id, def.key, request.params.id],
    );
    const different = await notSameAs(ctx.agency.id, def.key, request.params.id);
    // A lead may already be a member: said on the lead, not only when somebody converts it. Only by facts that say who somebody is, and only a member this person may open is named.
    const onFile = def.key === 'lead' && raw.status !== 'converted' && ctx.can('member.view') ? (await memberCandidates(ctx, raw)).filter((c) => identifies(c.reasons)) : [];
    const member = onFile.length ? onFile.filter((c) => c.open).map((c) => ({ id: c.id, name: c.name }))[0] ?? { id: null, name: null } : null;
    return { supported: true, candidates: (await duplicatesFor(ctx, def.key, raw, request.params.id)).candidates.filter((c) => !different.has(c.id)), merges, member };
  });

  /**
   * Merge: the kept record takes the chosen values, everything that pointed at the duplicate now
   * points at the kept record, and the duplicate is deleted (kept for audit). Fully undoable.
   */
  app.post<{ Params: { object: string } }>('/api/o/:object/merge', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ masterId: z.string().uuid(), duplicateId: z.string().uuid(), values: z.record(z.string(), z.unknown()).optional(), reason: z.string().trim().max(500).optional() }).parse(request.body);
    const objectKey = request.params.object;
    const def = getObject(objectKey);
    if (!def || !MATCH_RULES[objectKey] || objectKey === 'resource') throw badRequest('These records cannot be merged.');
    if (!ctx.can(`${objectKey}.edit`) || !ctx.can(`${objectKey}.delete`)) throw forbidden('Merging needs permission to change and delete these records.');
    // Members are one person's chart: only an identity steward joins two, and says why (MEMB-111, MEMB-112, SCRM-163).
    if (objectKey === 'member') {
      if (!(await mayMergeMembers(ctx, [body.masterId, body.duplicateId]))) throw forbidden('Member records are merged by a supervisor. Ask your supervisor to merge these two.');
      if (!body.reason) throw fieldError('reason', 'Reason is required.');
    }
    if (body.masterId === body.duplicateId) throw badRequest('Choose two different records.');
    const master = await getRecord(ctx, objectKey, body.masterId);
    const duplicate = await getRecord(ctx, objectKey, body.duplicateId);
    const table = tableOf(def);
    const [masterBefore] = await query<Record<string, unknown>>(`select * from ${table} where id = $1`, [master.id]);
    const [duplicateRaw] = await query<Record<string, unknown>>(`select * from ${table} where id = $1`, [duplicate.id]);
    const at = now();

    // Values chosen from the duplicate are saved through the normal save, so validation and audit apply.
    if (body.values && Object.keys(body.values).length) {
      // Unique values (such as the Medi-Cal ID) must leave the duplicate before the kept record can take them.
      const uniqueKeys = def.fields.filter((f) => f.unique && body.values![f.key] !== undefined).map((f) => f.key);
      const put = async (of: (k: string) => unknown) => { const v = storedValues(ctx.agency.id, def.fields, Object.fromEntries(uniqueKeys.map((k) => [k, of(k)]))); if (uniqueKeys.length) await query(`update ${table} set ${Object.keys(v).map((k, i) => `"${k}" = $${i + 2}`).join(', ')} where id = $1`, [duplicate.id, ...Object.values(v)]); };
      await put(() => null);
      try {
        await updateRecord(ctx, objectKey, master.id, body.values, { reason: 'Merge' });
      } catch (error) {
        await put((k) => duplicateRaw![k]);
        throw error;
      }
    }
    // Everything of the duplicate moves, also what this person may not open; only what they may open is counted for them.
    const repointed = await openTags('keeping', () => transaction(async (q) => {
      const moved: Array<{ table: string; field: string; ids: string[] }> = [];
      for (const ref of referencesTo(objectKey)) {
        const rows = await q<{ id: string }>(`update ${ref.table} set "${ref.field}" = $1, updated_at = $4, updated_by = $5 where "${ref.field}" = $2 and agency_id = $3 returning id`, [master.id, duplicate.id, ctx.agency.id, at, ctx.user.id]);
        if (rows.length) moved.push({ table: ref.table, field: ref.field, ids: rows.map((r) => r.id) });
      }
      for (const side of ['activity', 'attachment']) {
        const rows = await q<{ id: string }>(`update ${side} set record_id = $1 where object = $2 and record_id = $3 and agency_id = $4 returning id`, [master.id, objectKey, duplicate.id, ctx.agency.id]);
        if (rows.length) moved.push({ table: side, field: 'record_id', ids: rows.map((r) => r.id) });
      }
      // Links to people and organizations, and entries logged for several records, follow too.
      for (const [side, field] of [['crm_relationship', 'from_id'], ['crm_relationship', 'to_id']] as const) {
        const rows = await q<{ id: string }>(`update ${side} set ${field} = $1, updated_at = $4 where ${field} = $2 and agency_id = $3 returning id`, [master.id, duplicate.id, ctx.agency.id, at]);
        if (rows.length) moved.push({ table: side, field, ids: rows.map((r) => r.id) });
      }
      // In a campaign both were in, the kept record's own place stands.
      const placed = await q<{ id: string }>(`update crm_campaign_person p set record_id = $1, updated_at = $5 where p.object = $2 and p.record_id = $3 and p.agency_id = $4 and not exists (select 1 from crm_campaign_person k where k.campaign_id = p.campaign_id and k.object = $2 and k.record_id = $1) returning p.id`, [master.id, objectKey, duplicate.id, ctx.agency.id, at]);
      if (placed.length) moved.push({ table: 'crm_campaign_person', field: 'record_id', ids: placed.map((r) => r.id) });
      const grouped = await q<{ id: string }>(`update member_group_item i set member_id = $1 where i.member_id = $2 and i.agency_id = $3 and not exists (select 1 from member_group_item k where k.group_id = i.group_id and k.member_id = $1) returning i.id`, [master.id, duplicate.id, ctx.agency.id]);
      if (grouped.length) moved.push({ table: 'member_group_item', field: 'member_id', ids: grouped.map((r) => r.id) });
      // Everything else kept about the record: files linked to it, and every table that names it. A row the kept record
      // already has its own of (one sign-in for the member website, say) stays where it is, and the undo knows that.
      for (const other of await linkedTables(objectKey)) {
        // One of its own that the kept record already has: the rows of that table stay.
        const rows = await transaction((step) => step<{ id: string }>(`update ${other.table} set ${other.field} = $1 where ${other.field} = $2 and agency_id = $3${other.byObject ? ' and object = $4' : ''} returning ${other.id} as id`, [master.id, duplicate.id, ctx.agency.id, ...(other.byObject ? [objectKey] : [])]))
          .catch((error: { code?: string }) => { if (error.code !== '23505') throw error; return []; });
        if (rows.length) moved.push({ table: other.table, field: other.field, ids: rows.map((r) => r.id) });
      }
      await q(`insert into activity_link (activity_id, agency_id, object, record_id) select activity_id, agency_id, object, $1 from activity_link where record_id = $2 and agency_id = $3 on conflict do nothing`, [master.id, duplicate.id, ctx.agency.id]);
      await q(`update ${table} set deleted_at = $2, updated_at = $2, updated_by = $3 where id = $1`, [duplicate.id, at, ctx.user.id]);
      await q(`insert into merge_log (agency_id, object, master_id, duplicate_id, master_before, repointed, merged_by, merged_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [
        ctx.agency.id, objectKey, master.id, duplicate.id, sealedJson(ctx.agency.id, { master: masterBefore, duplicate: duplicateRaw }), JSON.stringify(moved), ctx.user.id, at,
      ]);
      // Who had the restricted records of one of the two open asks again, with a reason, for the joined record.
      if (objectKey === 'member') await q(`update tag_opening set ended_at = $3 where agency_id = $1 and member_id = any($2::uuid[]) and ended_at is null`, [ctx.agency.id, [master.id, duplicate.id], at]);
      return moved;
    }));
    const ids = new Map((await linkedTables(objectKey)).map((l) => [l.table, l.id])); let movedCount = 0;
    for (const r of repointed) if (!r.table.startsWith('tag_')) movedCount += (await query<{ n: number }>(`select count(*)::int as n from ${r.table} where ${ids.get(r.table) ?? 'id'} = any($1::uuid[])`, [r.ids]))[0]!.n;
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'merge', object: objectKey, recordId: master.id, recordLabel: String(master._name ?? ''), summary: `Merged ${String(duplicate._name ?? 'a duplicate')} into this record (${movedCount} linked items moved)${body.reason ? `. Reason: ${body.reason}` : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true, moved: movedCount };
  });

  app.post<{ Params: { id: string } }>('/api/merges/:id/undo', async (request) => {
    const ctx = await requireMember(request);
    const [log] = await query<{ id: string; object: string; master_id: string; duplicate_id: string; master_before: { master: Record<string, unknown>; duplicate: Record<string, unknown> }; repointed: Array<{ table: string; field: string; ids: string[] }>; undone_at: string | null }>(
      `select * from merge_log where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!log || log.undone_at) throw notFound('Merge');
    if (!ctx.can(`${log.object}.edit`) || !ctx.can(`${log.object}.delete`)) throw forbidden();
    const { reason } = z.object({ reason: z.string().trim().max(500).optional() }).parse(request.body ?? {});
    if (log.object === 'member') {
      if (!(await mayMergeMembers(ctx, [log.master_id, log.duplicate_id]))) throw forbidden('A merge of members is undone by a supervisor.');
      if (!reason) throw fieldError('reason', 'Reason is required.');
    }
    const def = getObject(log.object)!;
    const table = tableOf(def);
    const safeTables = new Set([...allObjects().map((o) => tableOf(o)), 'activity', 'attachment', 'crm_relationship', 'crm_campaign_person', 'member_group_item']);
    const restore = async (q: typeof query, id: string, snapshot: Record<string, unknown>, extra = '') => {
      const sets: string[] = [];
      const params: unknown[] = [id];
      const json = new Set(def.fields.filter((f) => f.type === 'json' && !f.sealed).map((f) => f.key));
      for (const [key, value] of Object.entries(storedValues(ctx.agency.id, def.fields, Object.fromEntries(def.fields.filter((f) => f.key in snapshot).map((f) => [f.key, snapshot[f.key]]))))) {
        params.push(json.has(key) && value !== null ? JSON.stringify(value) : value);
        sets.push(`"${key}" = $${params.length}`);
      }
      params.push(JSON.stringify(snapshot.custom ?? {}));
      sets.push(`custom = $${params.length}`);
      await q(`update ${table} set ${sets.join(', ')}${extra} where id = $1`, params);
    };
    const linked = await linkedTables(log.object);
    await openTags('keeping', () => transaction(async (q) => {
      if (log.object === 'member') await q(`update tag_opening set ended_at = $3 where agency_id = $1 and member_id = any($2::uuid[]) and ended_at is null`, [ctx.agency.id, [log.master_id, log.duplicate_id], now()]);
      for (const move of log.repointed) {
        const other = linked.find((l) => l.table === move.table && l.field === move.field);
        if ((!other && !safeTables.has(move.table)) || !/^[a-z_][a-z0-9_]*$/.test(move.field)) continue;
        await q(`update ${move.table} set "${move.field}" = $1 where ${other?.id ?? 'id'} = any($2::uuid[]) and "${move.field}" = $3`, [log.duplicate_id, move.ids, log.master_id]);
      }
      // The kept record goes back to how it was first, which frees any unique value it took; then the duplicate returns.
      await restore(q, log.master_id, log.master_before.master);
      await restore(q, log.duplicate_id, log.master_before.duplicate, ', deleted_at = null');
      await q(`update merge_log set undone_at = $2, undone_by = $3 where id = $1`, [log.id, now(), ctx.user.id]);
    }));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'unmerge', object: log.object, recordId: log.master_id, summary: `Undid a merge${reason ? `. Reason: ${reason}` : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true, restoredId: log.duplicate_id };
  });

  /** Turn a lead into a member with a referral (someone who needs services) or into an organization, contact and opportunity (a partner). */
  app.post<{ Params: { id: string } }>('/api/crm/leads/:id/convert', async (request) => {
    const ctx = await requireMember(request);
    return convertLead(ctx, request.params.id, convertInput.parse(request.body));
  });

  // ----- Public lead capture forms -----
  app.get('/api/crm/lead-forms', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'lead.view');
    return listForms(ctx);
  });

  app.post('/api/crm/lead-forms', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const saved = await saveForm(ctx, null, z.object({ name: z.string().trim().min(1, 'Form name is required.').max(80), config: formConfig, active: z.boolean().optional() }).parse(request.body));
    reply.code(201);
    return saved;
  });

  app.patch<{ Params: { id: string } }>('/api/crm/lead-forms/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    return saveForm(ctx, request.params.id, z.object({ name: z.string().trim().min(1).max(80).optional(), config: formConfig.optional(), active: z.boolean().optional() }).parse(request.body));
  });

  // Reads a photo of a business card or a referral cover sheet into the fields of a new contact or lead. The photo is not kept.
  app.post('/api/crm/business-card', async (request) => {
    const ctx = await requireMember(request); if (!ctx.can('contact.create') && !ctx.can('lead.create')) throw forbidden(); if (!request.isMultipart()) throw badRequest('Add a photo.');
    const part = await request.file({ limits: { files: 1, fileSize: 15 * 1024 * 1024 } }); if (!part) throw badRequest('Add a photo.'); const got = await receive(part.file);
    try {
      if (got.truncated) throw badRequest('The photo is larger than 15 MB. Take it again at a lower resolution.'); const { mime } = checkFileType(part.filename || 'card.jpg', got.head); if (mime !== 'image/jpeg' && mime !== 'image/png') throw badRequest('Use a JPG or PNG photo.'); await assertClean(got);
      const card = readPerson((await readImage(await readFile(got.tmpPath))).lines); if (!Object.keys(card.values).length) throw badRequest('Nothing could be read from this photo. Take it again in good light, or enter the values manually.');
      const [org] = card.values.company && ctx.can('organization.view') ? await query<{ id: string; name: string }>(`select id, name from o_organization where agency_id = $1 and deleted_at is null and lower(name) = lower($2) limit 1`, [ctx.agency.id, card.values.company]) : [];
      return { ...card, organization: org ?? null };
    } finally { await discard(got); }
  });

  app.post('/api/crm/lead-forms/test', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ config: formConfig, answers: z.record(z.string(), z.unknown()) }).parse(request.body);
    return tryForm(ctx, body.config, body.answers);
  });

  app.get<{ Params: { token: string }; Querystring: { lang?: string } }>('/api/public/lead-forms/:token', async (request) => showForm(request.params.token, request.query.lang === 'es' ? 'es' : 'en'));

  const recent = new Map<string, number[]>();
  app.post<{ Params: { token: string }; Querystring: { lang?: string } }>('/api/public/lead-forms/:token', async (request, reply) => {
    // Simple protection against floods: at most 5 submissions a minute from one network address.
    const key = `${request.params.token}:${request.ip}`;
    const stamps = (recent.get(key) ?? []).filter((t) => t > Date.now() - 60_000);
    if (stamps.length >= 5) return reply.code(429).send({ code: 'too_many', message: 'Too many tries. Please wait a minute.' });
    if (recent.size > 5000) recent.clear();
    recent.set(key, [...stamps, Date.now()]);
    return submitForm(request.params.token, z.record(z.string(), z.unknown()).parse(request.body), { ip: request.ip, userAgent: String(request.headers['user-agent'] ?? '').slice(0, 300) }, request.query.lang === 'es' ? 'es' : 'en');
  });
}

/** Logging a call, email, text, meeting or visit on a record also updates its "last contact" date and counts attempts on leads. */
export async function touchLastContact(agencyId: string, objectKey: string, recordId: string, type: string, occurredAt: Date | string): Promise<void> {
  if (!['call', 'email', 'sms', 'meeting', 'visit', 'letter'].includes(type)) return;
  const def = getObject(objectKey);
  if (!def) return;
  const day = dayIn(await zoneOf(query, agencyId), new Date(occurredAt));
  if (def.fields.some((f) => f.key === 'last_contact_date')) {
    await query(`update ${tableOf(def)} set last_contact_date = greatest(coalesce(last_contact_date, $3::date), $3::date) where id = $1 and agency_id = $2`, [recordId, agencyId, day]);
  }
  if (objectKey === 'lead') {
    await refreshScore(agencyId, recordId);
    await query(`update o_lead set contact_attempts = coalesce(contact_attempts, 0) + 1, status = case when status = 'new' then 'attempting' else status end, first_response_at = coalesce(first_response_at, $3) where id = $1 and agency_id = $2`, [recordId, agencyId, new Date(occurredAt)]);
  }
  if (objectKey === 'contact') {
    await query(`update o_organization set last_contact_date = greatest(coalesce(last_contact_date, $3::date), $3::date) where agency_id = $2 and id = (select organization_id from o_contact where id = $1)`, [recordId, agencyId, day]);
  }
}
