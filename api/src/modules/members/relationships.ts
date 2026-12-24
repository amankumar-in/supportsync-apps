// The people around a member on one page: who they live with, family and helpers, people from outside who support them, and whose
// helper they are themselves (MEMB-025, 050, 066). Precedent: Epic's family and support view.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { createRecord, getRecord, listRecords, picklistOptions, updateRecord, visibleNames } from '../../platform/engine.js';
import { registerDdl } from '../../platform/ddl.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { mayBeTold } from '../portal/service.js';

export interface Person {
  id: string; name: string; relationship: string | null; phone: string | null; memberId: string | null;
  household: boolean; tags: string[]; outsideHold: string | boolean; told: { words: string; basis: 'consent' | 'authority' | 'emergency' | 'none' } | null; access: 'on' | 'waiting' | null;
}

const rows = async (ctx: Ctx, key: string, field: string, id: string) => ctx.can(`${key}.view`) ? (await listRecords(ctx, key, { filters: [{ field, op: 'eq', value: id }], pageSize: 200 })).records : [];

async function relationships(ctx: Ctx, memberId: string) {
  const member = await getRecord(ctx, 'member', memberId);
  const contacts = await rows(ctx, 'member_contact', 'member_id', memberId);
  const theirs = await rows(ctx, 'member_contact', 'linked_member_id', memberId);
  const team = (await rows(ctx, 'care_team_member', 'member_id', memberId)).filter((t) => t.kind === 'outside' && t.active !== false);
  // A linked record is named only to someone who may open it (MEMB-050).
  const names = await visibleNames(ctx, 'member', [...contacts.map((c) => c.linked_member_id), ...theirs.map((c) => c.member_id)].filter(Boolean) as string[]);
  const today = agencyToday(ctx);
  const told = await mayBeTold(ctx, memberId);
  const grants = await query<{ contact_id: string; approved: boolean }>(`select contact_id, approved_at is not null as approved from portal_grant where agency_id = $1 and member_id = $2 and revoked_at is null and contact_id is not null`, [ctx.agency.id, memberId]);
  const [kinds, roles] = await Promise.all([picklistOptions(ctx.agency.id, 'relationship'), picklistOptions(ctx.agency.id, 'care_team_role')]);
  const word = (list: typeof kinds, v: unknown) => (v ? list.find((o) => o.value === v)?.label ?? null : null);
  const label = (v: unknown) => word(kinds, v);
  const people: Person[] = await Promise.all(contacts.map(async (c) => {
    const grant = grants.find((g) => g.contact_id === c.id);
    return {
      id: String(c.id), name: `${c.first_name} ${c.last_name}`.trim(), relationship: label(c.relationship), phone: c.phone ? String(c.phone) : null,
      memberId: c.linked_member_id && names.has(String(c.linked_member_id)) ? String(c.linked_member_id) : null, household: c.lives_with === true,
      tags: [c.is_primary_contact && 'Primary contact', c.is_emergency && 'Emergency contact', c.is_guardian && 'Legal guardian', c.authority_verified_on && !c.revoked_on && (!c.valid_until || String(c.valid_until).slice(0, 10) >= today) && 'Authority verified', c.is_next_of_kin && 'Next of kin', c.is_guarantor && 'Guarantor'].filter(Boolean) as string[],
      told: told.get(String(c.id)) ?? null, outsideHold: c.outside_safety_hold ? String(c.outside_safety_hold_reason ?? '') || true : false, access: grant ? (grant.approved ? 'on' as const : 'waiting' as const) : null,
    };
  }));
  return {
    hold: member.safety_hold === true,
    people,
    outside: team.map((t) => ({ id: String(t.id), name: String(t.name), role: word(roles, t.role), organization: t.organization_name ? String(t.organization_name) : null, phone: t.phone ? String(t.phone) : null })),
    helperFor: theirs.filter((c) => names.has(String(c.member_id))).map((c) => ({ id: String(c.id), memberId: String(c.member_id), name: names.get(String(c.member_id))!, relationship: label(c.relationship) })),
  };
}

const memberId = z.uuid('Member is required.').describe('The member.');

defineAction({
  name: 'list_member_relationships', title: 'List a member’s family, helpers and supports', effect: 'read', permission: ['member.view'],
  description: 'The people around one member: household, family and helpers with what staff may tell each, outside supports, and members this person is a helper for.',
  input: z.object({ member_id: memberId }),
  run: (ctx, i) => relationships(ctx, i.member_id),
});

// A date that nobody stands behind was typed before checks were recorded: it counts as not checked, and no name is made up for it.
registerDdl(`do $$ begin if exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'o_member_contact' and column_name = 'authority_verified_by') then
  update o_member_contact set authority_verified_on = null where authority_verified_on is not null and authority_verified_by is null; end if; end $$`);

defineAction({
  name: 'check_authority', title: 'Check a helper’s authority', effect: 'change', permission: ['member_contact.edit'],
  description: 'Records that you have seen the paper behind a helper’s authority to act for the member. The date and your name are set by the software.',
  input: z.object({ contact_id: z.uuid('Helper is required.').describe('The family or helper record.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'member_contact', i.contact_id);
    if (!c.is_guardian && !c.may_sign) throw badRequest('Record first that this person is a legal guardian or may sign.');
    if (!String(c.authority_basis ?? '').trim()) throw badRequest('Enter the authority basis first.');
    if (c.revoked_on || (c.valid_until && new Date(c.valid_until as string).toISOString().slice(0, 10) < agencyToday(ctx))) throw conflict('This authority has ended.');
    await updateRecord(ctx, 'member_contact', c.id, { authority_verified_on: agencyToday(ctx), authority_verified_by: ctx.user.id }, { system: true, reason: 'Authority checked' });
    return { checked_on: agencyToday(ctx) };
  },
});

defineAction({
  name: 'set_outside_safety_hold', title: 'Exclude a helper from a safety hold', effect: 'final', permission: ['member.edit'],
  description: 'While a safety hold is on a member, records that a helper is not covered by it, with the reason, or that the hold covers them again. The date and your name are recorded.',
  input: z.object({
    contact_id: z.uuid('Helper is required.').describe('The family or helper record.'),
    outside: z.boolean().describe('True: the hold does not cover them. False: it does.'),
    reason: z.string().trim().max(500).optional().describe('Why they are not covered. Required when outside is true.'),
  }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'member_contact', i.contact_id);
    const member = await getRecord(ctx, 'member', String(c.member_id));
    if (member.safety_hold !== true) throw conflict('There is no safety hold on this member.');
    if (i.outside && !i.reason) throw fieldError('reason', 'Reason is required.');
    await updateRecord(ctx, 'member_contact', c.id, { outside_safety_hold: i.outside, outside_safety_hold_reason: i.outside ? i.reason : null, outside_safety_hold_on: i.outside ? agencyToday(ctx) : null, outside_safety_hold_by: i.outside ? ctx.user.id : null }, { system: true, reason: i.outside ? `Not covered by the safety hold: ${i.reason}` : 'Covered by the safety hold again' });
    return { outside: i.outside };
  },
});

defineAction({
  name: 'add_member_as_helper', title: 'Add another member as family or helper', effect: 'change', permission: ['member.view', 'member_contact.create'],
  description: 'Adds a person who is also a member of this agency to a member’s family and helpers, linked to their own record so that nothing is typed twice.',
  input: z.object({ member_id: memberId, other_id: z.uuid('Choose the person.').describe('The person’s own member record.'), relationship: z.string().min(1, 'Relationship is required.').describe('What the person is to the member.'), lives_with: z.boolean().default(false).describe('They live together.') }),
  run: async (ctx, i) => {
    if (i.other_id === i.member_id) throw fieldError('other_id', 'You can’t add someone as their own family member.');
    await getRecord(ctx, 'member', i.member_id);
    const other = await getRecord(ctx, 'member', i.other_id);
    const [had] = await query(`select 1 from o_member_contact where agency_id = $1 and member_id = $2 and linked_member_id = $3 and deleted_at is null`, [ctx.agency.id, i.member_id, i.other_id]);
    if (had) throw fieldError('other_id', 'This person is already listed.');
    return createRecord(ctx, 'member_contact', { member_id: i.member_id, linked_member_id: i.other_id, first_name: other.first_name, last_name: other.last_name, relationship: i.relationship, lives_with: i.lives_with, phone: other.confidential_phone ? null : other.phone ?? null, email: other.email ?? null, language: other.spoken_language ?? null });
  },
});

const ADDRESS = ['street', 'unit', 'city', 'state', 'zip', 'county'];

defineAction({
  name: 'add_household_member', title: 'Add a household member', effect: 'change', permission: ['member.create', 'member_contact.create'],
  description: 'Creates a new member who lives with this one, copying only the shared details that are chosen. Notes, consents, authorizations and health information are never copied.',
  input: z.object({
    member_id: memberId,
    first_name: z.string().trim().min(1, 'First name is required.').describe('The new member’s first name.'), last_name: z.string().trim().min(1, 'Last name is required.').describe('The new member’s last name.'),
    date_of_birth: z.iso.date('Date of birth is required.').describe('The new member’s date of birth.'),
    relationship: z.string().min(1, 'Relationship is required.').describe('What the present member is to the new one.'),
    copy: z.array(z.enum(['address', 'phone', 'family', 'subscriber'])).default([]).describe('Which shared details to copy: address, phone, family contacts, insurance subscriber.'),
  }),
  run: async (ctx, i) => {
    const source = await getRecord(ctx, 'member', i.member_id);
    // Sent twice, or already on file: the person is linked as family instead of being made again.
    const [same] = await query(`select 1 from o_member where agency_id = $1 and deleted_at is null and lower(first_name) = lower($2) and lower(last_name) = lower($3) and date_of_birth = $4::date limit 1`, [ctx.agency.id, i.first_name, i.last_name, i.date_of_birth]);
    if (same) throw fieldError('first_name', 'A member with this name and date of birth is already on file. Use “Add a member as family”.');
    const copy = new Set(i.copy); const left: string[] = [];
    const values: Record<string, unknown> = { first_name: i.first_name, last_name: i.last_name, date_of_birth: i.date_of_birth };
    if (copy.has('address')) { if (source.safety_hold || source.confidential_address) left.push('The address was not copied: it is protected on the other record.'); else for (const k of ADDRESS) if (source[k]) values[k] = source[k]; }
    if (copy.has('phone')) { if (source.safety_hold || source.confidential_phone) left.push('The phone number was not copied: it is protected on the other record.'); else if (source.phone) values.phone = source.phone; }
    const created = await createRecord(ctx, 'member', values);
    await createRecord(ctx, 'member_contact', { member_id: created.id, linked_member_id: source.id, first_name: source.first_name, last_name: source.last_name, relationship: i.relationship, lives_with: true, phone: source.confidential_phone || source.safety_hold ? null : source.phone ?? null });
    if (copy.has('family')) {
      for (const c of await rows(ctx, 'member_contact', 'member_id', source.id)) {
        if (c.revoked_on) continue;
        // Who they are and how to reach them. Permissions and authority belong to one member and are asked again.
        await createRecord(ctx, 'member_contact', { member_id: created.id, first_name: c.first_name, last_name: c.last_name, relationship: c.relationship ?? null, phone: c.phone ?? null, email: c.email ?? null, language: c.language ?? null, linked_member_id: c.linked_member_id ?? null, lives_with: c.lives_with === true });
      }
    }
    if (copy.has('subscriber') && ctx.can('coverage.create')) {
      const covers = (await rows(ctx, 'coverage', 'member_id', source.id)).filter((c) => c.subscriber_name && c.status !== 'inactive' && !c.end_date);
      if (!covers.length) left.push('No insurance with a subscriber to copy.');
      for (const c of covers) await createRecord(ctx, 'coverage', { member_id: created.id, payer_id: c.payer_id, plan_name: c.plan_name ?? null, group_number: c.group_number ?? null, rank: c.rank, ...Object.fromEntries(['subscriber_name', 'subscriber_relationship', 'subscriber_date_of_birth', 'subscriber_sex', 'subscriber_phone', 'subscriber_address'].map((k) => [k, c[k] ?? null])) });
    }
    return { id: created.id, left };
  },
});
