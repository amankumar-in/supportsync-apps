// Relationship management beyond plain records: finding and merging duplicates (with undo),
// turning a lead into a member and referral or into a partner organization, keeping "last contact"
// current from the timeline, and public lead capture forms.
import { agencyToday, dayIn, zoneOf } from '../lib/agency-date.js';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, transaction } from '../db/client.js';
import { now } from '../lib/clock.js';
import { assertCan, requireMember, type Ctx } from '../lib/context.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { registerDdl, tableOf } from '../platform/ddl.js';
import { agencyPicklists, createRecord, getRecord, nameExpr, normalizePhone, updateRecord, visibleIds } from '../platform/engine.js';
import { allObjects, getObject } from '../platform/registry.js';

registerDdl(
  `create table if not exists merge_log (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, object text not null, master_id uuid not null, duplicate_id uuid not null,
     master_before jsonb not null, repointed jsonb not null, merged_by text, merged_at timestamptz not null, undone_at timestamptz, undone_by text)`,
  `create index if not exists merge_log_idx on merge_log (agency_id, object, master_id)`,
  `create table if not exists lead_form (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, token text not null unique,
     config jsonb not null default '{}', active boolean not null default true, submissions integer not null default 0, created_by text, created_at timestamptz not null)`,
);

/** Which fields identify the same real-world thing, per record type. */
const MATCH_RULES: Record<string, { exact: string[][]; fuzzyName?: string[]; phones?: string[]; emails?: string[] }> = {
  member: { exact: [['cin'], ['mbi'], ['ssn']], fuzzyName: ['first_name', 'last_name'], phones: ['phone', 'phone_alt'], emails: ['email'] },
  lead: { exact: [['cin']], fuzzyName: ['first_name', 'last_name'], phones: ['phone'], emails: ['email'] },
  contact: { exact: [], fuzzyName: ['first_name', 'last_name'], phones: ['phone', 'mobile'], emails: ['email'] },
  organization: { exact: [['npi'], ['tax_id']], fuzzyName: ['name'], phones: ['phone'], emails: ['email'] },
  payer: { exact: [['payer_id']], fuzzyName: ['name'] },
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
    const conditions = keys.map((k, i) => `upper(t."${k}") = upper($${i + 2})`);
    add(await query(`${base} and ${conditions.join(' and ')} limit 10`, [ctx.agency.id, ...keys.map((k) => String(values[k]))]), `Same ${keys.map(label).join(' and ')}`, objectKey === 'payer' ? 35 : 90);
  }
  const email = (rules.emails ?? []).map((k) => values[k]).find(Boolean);
  if (email) {
    const columns = (rules.emails ?? []).map((k) => `lower(t."${k}") = lower($2)`).join(' or ');
    add(await query(`${base} and (${columns}) limit 10`, [ctx.agency.id, String(email)]), 'Same email', 60);
  }
  for (const key of rules.phones ?? []) {
    const phone = values[key] ? normalizePhone(String(values[key])) : null;
    if (!phone) continue;
    const columns = (rules.phones ?? []).map((k) => `t."${k}" = $2`).join(' or ');
    add(await query(`${base} and (${columns}) limit 10`, [ctx.agency.id, phone]), 'Same phone number', 45);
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
  // A name the person had before counts too: the same date of birth with that name in the other record's former names.
  if (objectKey === 'member' && values.last_name && values.date_of_birth) {
    add(await query(`${base} and t.date_of_birth = $2::date and strpos(lower(coalesce(t.former_names, '')), lower($3)) > 0 limit 10`, [ctx.agency.id, String(values.date_of_birth).slice(0, 10), String(values.last_name)]), 'Former name and same date of birth', 70);
  }
  return [...found.values()].filter((c) => c.score >= 40).sort((a, b) => b.score - a.score).slice(0, 10);
}

/** What the person may open, and how many matches they may not. A hidden match is counted, never named. */
async function duplicatesFor(ctx: Ctx, objectKey: string, values: Record<string, unknown>, excludeId?: string) {
  const all = await findDuplicates(ctx, objectKey, values, excludeId); const seen = await visibleIds(ctx, objectKey, all.map((c) => c.id)); const candidates = all.filter((c) => seen.has(c.id));
  return { candidates, hidden: all.length - candidates.length };
}

/** Every lookup field anywhere that can point at a record of this type. */
function referencesTo(objectKey: string): Array<{ table: string; field: string }> {
  return allObjects().flatMap((o) => o.fields.filter((f) => f.type === 'lookup' && f.ref === objectKey).map((f) => ({ table: tableOf(o), field: f.key })));
}

const leadFormConfig = z.object({
  heading: z.string().max(120).optional(), intro: z.string().max(600).optional(), thanks: z.string().max(400).optional(),
  fields: z.array(z.enum(['last_name', 'company', 'phone', 'email', 'preferred_contact', 'best_time', 'language', 'interests', 'need', 'date_of_birth', 'zip', 'county'])).max(12).optional(),
  required: z.array(z.string()).optional(), source: z.string().max(60).optional(), ownerId: z.string().nullable().optional(), campaignId: z.string().uuid().nullable().optional(), consentText: z.string().max(600).optional(),
});

export async function crmRoutes(app: FastifyInstance) {
  app.post('/api/duplicates/check', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ object: z.string(), values: z.record(z.string(), z.unknown()), excludeId: z.string().uuid().optional() }).parse(request.body);
    if (!ctx.can(`${body.object}.view`)) throw forbidden();
    return duplicatesFor(ctx, body.object, body.values, body.excludeId);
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
    return { supported: true, ...(await duplicatesFor(ctx, def.key, raw, request.params.id)), merges };
  });

  /**
   * Merge: the kept record takes the chosen values, everything that pointed at the duplicate now
   * points at the kept record, and the duplicate is deleted (kept for audit). Fully undoable.
   */
  app.post<{ Params: { object: string } }>('/api/o/:object/merge', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ masterId: z.string().uuid(), duplicateId: z.string().uuid(), values: z.record(z.string(), z.unknown()).optional() }).parse(request.body);
    const objectKey = request.params.object;
    const def = getObject(objectKey);
    if (!def || !MATCH_RULES[objectKey]) throw badRequest('These records cannot be merged.');
    if (!ctx.can(`${objectKey}.edit`) || !ctx.can(`${objectKey}.delete`)) throw forbidden('Merging needs permission to change and delete these records.');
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
      if (uniqueKeys.length) await query(`update ${table} set ${uniqueKeys.map((k) => `"${k}" = null`).join(', ')} where id = $1`, [duplicate.id]);
      try {
        await updateRecord(ctx, objectKey, master.id, body.values, { reason: 'Merge' });
      } catch (error) {
        if (uniqueKeys.length) await query(`update ${table} set ${uniqueKeys.map((k, i) => `"${k}" = $${i + 2}`).join(', ')} where id = $1`, [duplicate.id, ...uniqueKeys.map((k) => duplicateRaw![k])]);
        throw error;
      }
    }
    const repointed = await transaction(async (q) => {
      const moved: Array<{ table: string; field: string; ids: string[] }> = [];
      for (const ref of referencesTo(objectKey)) {
        const rows = await q<{ id: string }>(`update ${ref.table} set "${ref.field}" = $1, updated_at = $4, updated_by = $5 where "${ref.field}" = $2 and agency_id = $3 returning id`, [master.id, duplicate.id, ctx.agency.id, at, ctx.user.id]);
        if (rows.length) moved.push({ table: ref.table, field: ref.field, ids: rows.map((r) => r.id) });
      }
      for (const side of ['activity', 'attachment']) {
        const rows = await q<{ id: string }>(`update ${side} set record_id = $1 where object = $2 and record_id = $3 and agency_id = $4 returning id`, [master.id, objectKey, duplicate.id, ctx.agency.id]);
        if (rows.length) moved.push({ table: side, field: 'record_id', ids: rows.map((r) => r.id) });
      }
      await q(`update ${table} set deleted_at = $2, updated_at = $2, updated_by = $3 where id = $1`, [duplicate.id, at, ctx.user.id]);
      await q(`insert into merge_log (agency_id, object, master_id, duplicate_id, master_before, repointed, merged_by, merged_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [
        ctx.agency.id, objectKey, master.id, duplicate.id, JSON.stringify({ master: masterBefore, duplicate: duplicateRaw }), JSON.stringify(moved), ctx.user.id, at,
      ]);
      return moved;
    });
    const movedCount = repointed.reduce((n, r) => n + r.ids.length, 0);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'merge', object: objectKey, recordId: master.id, recordLabel: String(master._name ?? ''), summary: `Merged ${String(duplicate._name ?? 'a duplicate')} into this record (${movedCount} linked items moved)`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true, moved: movedCount };
  });

  app.post<{ Params: { id: string } }>('/api/merges/:id/undo', async (request) => {
    const ctx = await requireMember(request);
    const [log] = await query<{ id: string; object: string; master_id: string; duplicate_id: string; master_before: { master: Record<string, unknown>; duplicate: Record<string, unknown> }; repointed: Array<{ table: string; field: string; ids: string[] }>; undone_at: string | null }>(
      `select * from merge_log where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!log || log.undone_at) throw notFound('Merge');
    if (!ctx.can(`${log.object}.edit`) || !ctx.can(`${log.object}.delete`)) throw forbidden();
    const def = getObject(log.object)!;
    const table = tableOf(def);
    const safeTables = new Set([...allObjects().map((o) => tableOf(o)), 'activity', 'attachment']);
    const restore = async (q: typeof query, id: string, snapshot: Record<string, unknown>, extra = '') => {
      const sets: string[] = [];
      const params: unknown[] = [id];
      for (const field of def.fields) {
        if (!(field.key in snapshot)) continue;
        const value = snapshot[field.key];
        params.push(field.type === 'json' && value !== null ? JSON.stringify(value) : value);
        sets.push(`"${field.key}" = $${params.length}`);
      }
      params.push(JSON.stringify(snapshot.custom ?? {}));
      sets.push(`custom = $${params.length}`);
      await q(`update ${table} set ${sets.join(', ')}${extra} where id = $1`, params);
    };
    await transaction(async (q) => {
      for (const move of log.repointed) {
        if (!safeTables.has(move.table) || !/^[a-z_][a-z0-9_]*$/.test(move.field)) continue;
        await q(`update ${move.table} set "${move.field}" = $1 where id = any($2::uuid[]) and "${move.field}" = $3`, [log.duplicate_id, move.ids, log.master_id]);
      }
      // The kept record goes back to how it was first, which frees any unique value it took; then the duplicate returns.
      await restore(q, log.master_id, log.master_before.master);
      await restore(q, log.duplicate_id, log.master_before.duplicate, ', deleted_at = null');
      await q(`update merge_log set undone_at = $2, undone_by = $3 where id = $1`, [log.id, now(), ctx.user.id]);
    });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'unmerge', object: log.object, recordId: log.master_id, summary: 'Undid a merge', ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true, restoredId: log.duplicate_id };
  });

  /** Turn a lead into a member with a referral (someone who needs services) or into an organization, contact and opportunity (a partner). */
  app.post<{ Params: { id: string } }>('/api/crm/leads/:id/convert', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({
      mode: z.enum(['member', 'partner']),
      existingMemberId: z.string().uuid().optional(), programId: z.string().uuid().optional(), payerId: z.string().uuid().optional(), dateOfBirth: z.string().optional(), lastName: z.string().max(255).optional(),
      existingOrganizationId: z.string().uuid().optional(), organizationName: z.string().max(255).optional(), createOpportunity: z.boolean().optional(), opportunityName: z.string().max(255).optional(),
    }).parse(request.body);
    assertCan(ctx, 'lead.edit');
    const lead = await getRecord(ctx, 'lead', request.params.id);
    if (lead.status === 'converted') throw badRequest('This lead was already converted.');
    const today = agencyToday(ctx);
    const result: Record<string, string> = {};
    const opt = (value: unknown) => (value === null || value === undefined || value === '' ? undefined : value);

    if (body.mode === 'member') {
      assertCan(ctx, 'member.create');
      assertCan(ctx, 'referral.create');
      if (!body.programId) throw badRequest('Choose the program the person is being referred to.');
      let memberId = body.existingMemberId;
      if (!memberId) {
        const dob = body.dateOfBirth ?? (lead.date_of_birth as string | null);
        const lastName = body.lastName?.trim() || (lead.last_name as string | null);
        if (!dob) throw badRequest('Enter the person’s date of birth to create a member record.');
        if (!lastName) throw badRequest('Enter the person’s last name.');
        const member = await createRecord(ctx, 'member', {
          first_name: lead.first_name, last_name: lastName, date_of_birth: dob, cin: opt(lead.cin), phone: opt(lead.phone), email: opt(lead.email), preferred_contact: opt(lead.preferred_contact), best_time: opt(lead.best_time),
          ok_text: Boolean(lead.sms_ok), street: opt(lead.street), unit: opt(lead.unit), city: opt(lead.city), state: opt(lead.state), zip: opt(lead.zip), county: opt(lead.county), spoken_language: opt(lead.language), status: 'prospect',
        });
        memberId = member.id;
      }
      const member = await getRecord(ctx, 'member', memberId);
      // Coverage with the chosen plan, so eligibility can be checked straight away (the answer fills in the dates).
      if (body.payerId && getObject('coverage')) {
        const [has] = await query<{ id: string }>(`select id from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null limit 1`, [ctx.agency.id, memberId, body.payerId]);
        if (!has) await createRecord(ctx, 'coverage', { member_id: memberId, payer_id: body.payerId, status: 'active', rank: 1 }, { system: true, reason: `From lead ${String(lead.number ?? '')}`.trim() });
      }
      const address = [member.street, member.unit, member.city, member.state, member.zip].filter((v) => typeof v === 'string' && v.trim()).join(', ');
      const referral = await createRecord(ctx, 'referral', {
        program_id: body.programId, payer_id: body.payerId, member_id: memberId, status: 'new', origin: 'self_or_family', person_first_name: member.first_name, person_last_name: member.last_name,
        person_dob: member.date_of_birth, person_cin: opt((member._masked as string[] | undefined)?.includes('cin') ? undefined : member.cin), person_phone: opt(member.phone), person_address: address || undefined, person_language: opt(member.spoken_language), source_organization_id: opt(lead.referred_by_org_id), source_contact_id: opt(lead.referred_by_contact_id),
        reason: opt(lead.need), notes: `Created from lead ${String(lead.number ?? '')}.`, owner_id: opt(lead.owner_id),
      });
      await updateRecord(ctx, 'lead', lead.id, { status: 'converted', converted_member_id: memberId, converted_referral_id: referral.id, converted_on: today }, { system: true });
      result.memberId = memberId;
      result.referralId = referral.id;
    } else {
      assertCan(ctx, 'organization.create');
      assertCan(ctx, 'contact.create');
      let organizationId = body.existingOrganizationId;
      if (!organizationId) {
        const name = body.organizationName?.trim() || (lead.company as string | null);
        if (!name) throw badRequest('Enter the organization’s name.');
        organizationId = (await createRecord(ctx, 'organization', { name, phone: opt(lead.phone), email: opt(lead.email), street: opt(lead.street), city: opt(lead.city), state: opt(lead.state), zip: opt(lead.zip), county: opt(lead.county), relationships: ['prospect'], owner_id: opt(lead.owner_id) })).id;
      }
      const contact = await createRecord(ctx, 'contact', { first_name: lead.first_name, last_name: body.lastName?.trim() || lead.last_name || 'Unknown', organization_id: organizationId, phone: opt(lead.phone), email: opt(lead.email), preferred_contact: opt(lead.preferred_contact), language: opt(lead.language), owner_id: opt(lead.owner_id) });
      result.organizationId = organizationId;
      result.contactId = contact.id;
      if (body.createOpportunity && ctx.can('opportunity.create')) {
        const opportunity = await createRecord(ctx, 'opportunity', { name: body.opportunityName?.trim() || `Partnership with ${String(lead.company ?? lead.first_name)}`, organization_id: organizationId, contact_id: contact.id, stage: 'identified', campaign_id: opt(lead.campaign_id), description: opt(lead.need), owner_id: opt(lead.owner_id) });
        result.opportunityId = opportunity.id;
      }
      await updateRecord(ctx, 'lead', lead.id, { status: 'converted', converted_on: today, converted_organization_id: organizationId, converted_opportunity_id: result.opportunityId ?? null }, { system: true });
    }
    // The lead's timeline travels with it so nothing said before conversion is lost.
    const target = result.memberId ? { object: 'member', id: result.memberId } : { object: 'organization', id: result.organizationId! };
    await query(
      `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at)
       select agency_id, $3, $4::uuid, type, subject, body, meta || '{"from_lead": true}'::jsonb, false, occurred_at, user_id, created_at, updated_at from activity where agency_id = $1 and object = 'lead' and record_id = $2 and deleted_at is null and type <> 'stage_change'`,
      [ctx.agency.id, lead.id, target.object, target.id],
    );
    return result;
  });

  // ----- Public lead capture forms -----
  app.get('/api/crm/lead-forms', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'lead.view');
    return { forms: await query(`select id, name, token, config, active, submissions, created_at from lead_form where agency_id = $1 order by created_at desc`, [ctx.agency.id]) };
  });

  app.post('/api/crm/lead-forms', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ name: z.string().min(1).max(80), config: leadFormConfig }).parse(request.body);
    const [row] = await query(`insert into lead_form (agency_id, name, token, config, created_by, created_at) values ($1,$2,$3,$4,$5,$6) returning id, token`, [ctx.agency.id, body.name, randomBytes(18).toString('base64url'), JSON.stringify(body.config), ctx.user.id, now()]);
    reply.code(201);
    return row;
  });

  app.patch<{ Params: { id: string } }>('/api/crm/lead-forms/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ name: z.string().min(1).max(80).optional(), config: leadFormConfig.optional(), active: z.boolean().optional() }).parse(request.body);
    const rows = await query(`update lead_form set name = coalesce($3, name), config = coalesce($4, config), active = coalesce($5, active) where id = $1 and agency_id = $2 returning id`, [request.params.id, ctx.agency.id, body.name ?? null, body.config ? JSON.stringify(body.config) : null, body.active ?? null]);
    if (!rows.length) throw notFound('Form');
    return { ok: true };
  });

  app.get<{ Params: { token: string } }>('/api/public/lead-forms/:token', async (request) => {
    const [form] = await query<{ name: string; config: Record<string, unknown>; agency: string; branding: Record<string, unknown>; agency_id: string }>(
      `select f.name, f.config, a.name as agency, a.branding, f.agency_id from lead_form f join agency a on a.id = f.agency_id where f.token = $1 and f.active`, [request.params.token]);
    if (!form) throw notFound('Form');
    const lists = await agencyPicklists(form.agency_id);
    const options = (key: string) => lists.find((l) => l.key === key)?.options.filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })) ?? [];
    return { name: form.name, agency: form.agency, primaryColor: form.branding.primaryColor ?? null, config: form.config, options: { interests: options('lead_interest'), language: options('language'), preferred_contact: options('contact_method'), county: options('county_ca') } };
  });

  const recent = new Map<string, number[]>();
  app.post<{ Params: { token: string } }>('/api/public/lead-forms/:token', async (request, reply) => {
    const [form] = await query<{ id: string; agency_id: string; config: z.infer<typeof leadFormConfig>; created_by: string | null }>(`select id, agency_id, config, created_by from lead_form where token = $1 and active`, [request.params.token]);
    if (!form) throw notFound('Form');
    // Simple protection against floods: at most 5 submissions a minute from one network address.
    const key = `${form.id}:${request.ip}`;
    const stamps = (recent.get(key) ?? []).filter((t) => t > Date.now() - 60_000);
    if (stamps.length >= 5) return reply.code(429).send({ code: 'too_many', message: 'Too many tries. Please wait a minute.' });
    recent.set(key, [...stamps, Date.now()]);
    const body = z.object({
      first_name: z.string().min(1).max(100), last_name: z.string().max(100).optional(), company: z.string().max(200).optional(), phone: z.string().max(30).optional(), email: z.string().max(200).optional(),
      preferred_contact: z.string().optional(), best_time: z.string().max(100).optional(), language: z.string().optional(), interests: z.array(z.string()).optional(), need: z.string().max(4000).optional(),
      date_of_birth: z.string().optional(), zip: z.string().max(10).optional(), county: z.string().optional(), consent: z.boolean().optional(), website: z.string().optional(),
    }).parse(request.body);
    // "website" is a hidden field people never see; anything in it means a robot filled the form.
    if (body.website) return { ok: true };
    if (!body.phone && !body.email) throw badRequest('Enter a phone number or an email so we can reach you.');
    const owner = form.config.ownerId ?? form.created_by;
    if (!owner) throw badRequest('This form is not ready yet.');
    const [agencyRow] = await query<Ctx['agency']>(`select * from agency where id = $1`, [form.agency_id]);
    const systemCtx: Ctx = {
      user: { id: owner, name: 'Website form', email: '' }, agency: agencyRow!, membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} },
      role: { id: '', key: 'system', name: 'System', record_access: 'all' }, permissions: new Set(), can: () => true, ip: request.ip, userAgent: String(request.headers['user-agent'] ?? '').slice(0, 300),
    };
    const { website: _website, consent, ...fields } = body;
    const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== '' && v !== undefined));
    await createRecord(systemCtx, 'lead', { ...clean, status: 'new', source: form.config.source ?? 'website_form', source_detail: 'Online form', campaign_id: form.config.campaignId ?? undefined, consent_to_contact: Boolean(consent), owner_id: owner }, { system: true });
    await query(`update lead_form set submissions = submissions + 1 where id = $1`, [form.id]);
    return { ok: true };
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
    await query(`update o_lead set contact_attempts = coalesce(contact_attempts, 0) + 1, status = case when status = 'new' then 'attempting' else status end, first_response_at = coalesce(first_response_at, $3) where id = $1 and agency_id = $2`, [recordId, agencyId, new Date(occurredAt)]);
  }
  if (objectKey === 'contact') {
    await query(`update o_organization set last_contact_date = greatest(coalesce(last_contact_date, $3::date), $3::date) where agency_id = $2 and id = (select organization_id from o_contact where id = $1)`, [recordId, agencyId, day]);
  }
}
