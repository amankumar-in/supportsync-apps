// Reading and changing a confidential address: one member at a time, by whoever holds the permission, with the reason in the audit trail (COMP-156).
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { REVEAL } from '../../platform/confidential-address.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { addressLines } from './contact-use.js';

type Row = Record<string, string | null>;
const lineOf = (r: Row) => { const t = (k: string) => String(r[k] ?? '').trim(); return addressLines({ street: t('street'), unit: t('unit'), city: t('city'), state: t('state'), zip: t('zip'), from: 'home' }).join(', ') || null; };
const reason = z.string().trim().min(3, 'Say why the address is needed.').max(500).describe('Why the address is needed. It is kept in the audit trail.');
/** The member may be opened by this person, and their address is confidential. */
async function closedMember(ctx: Ctx, id: string): Promise<void> { const m = await getRecord(ctx, 'member', id); if (m.confidential_address !== true) throw badRequest('This member’s address is not confidential. It is on the record.'); }

defineAction({
  name: 'show_confidential_address', title: 'Show a confidential address', effect: 'read', permission: [REVEAL], description: 'The real address of one member with a confidential address, and any other confidential place on file. Needs a reason. Each look is logged.',
  input: z.object({ member_id: z.uuid().describe('The member.'), reason }),
  run: async (ctx, i) => {
    await closedMember(ctx, i.member_id);
    const [m] = await query<Row & { no_fixed_address: never }>(`select street, unit, city, state, zip, location_notes, location_times, location_ask_for, no_fixed_address from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, i.member_id]);
    const others = await query<Row>(`select contact_name as name, street, unit, city, state, zip from o_member_address where agency_id = $1 and member_id = $2 and confidential is true and deleted_at is null
      union all select concat_ws(' ', first_name, last_name), street, unit, city, state, zip from o_member_contact where agency_id = $1 and member_id = $2 and lives_with is true and deleted_at is null`, [ctx.agency.id, i.member_id]);
    // Without its line in the audit trail the address is not shown.
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'member', recordId: i.member_id, summary: 'Looked at the confidential address', reason: i.reason, restricted: true, ip: ctx.ip, userAgent: ctx.userAgent });
    const places = others.flatMap((o) => { const address = lineOf(o); return address ? [{ name: o.name, address }] : []; }); const address = m!.no_fixed_address ? null : lineOf(m!);
    return {
      text: [address ?? (m!.no_fixed_address ? 'No fixed address' : 'Not on file'), ...places.map((o) => `${o.name ?? 'Another address'}: ${o.address}`)].join('\n'),
      address, no_fixed_address: Boolean(m!.no_fixed_address), notes: [m!.location_notes, m!.location_times, m!.location_ask_for && `Ask for ${m!.location_ask_for}`].filter(Boolean),
      others: places,
    };
  },
});
const part = (max: number) => z.string().trim().max(max).nullish();
defineAction({
  name: 'change_confidential_address', title: 'Change a confidential address', effect: 'change', permission: [REVEAL], description: 'Replaces the real address of one member with a confidential address. Needs a reason.',
  input: z.object({ member_id: z.uuid().describe('The member.'), street: z.string().trim().min(1, 'Street is required.').max(200).describe('Street.'), unit: part(60).describe('Apartment or unit.'), city: z.string().trim().min(1, 'City is required.').max(80).describe('City.'), state: z.string().trim().length(2, 'State: two letters.').default('CA').describe('State, two letters.'), zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'ZIP code: five digits.').describe('ZIP code.'), location_notes: part(500).describe('Notes on finding the place.'), reason }),
  run: async (ctx, i) => {
    await closedMember(ctx, i.member_id); const { member_id, reason: why, ...address } = i;
    if (/confidential|see above|same/i.test(address.street)) throw fieldError('street', 'Street: enter the address itself.');
    await updateRecord(ctx, 'member', member_id, { ...address, unit: address.unit || null, location_notes: address.location_notes || null }, { system: true, reason: why }); return { ok: true };
  },
});
