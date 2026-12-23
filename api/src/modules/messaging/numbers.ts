// The agency's texting numbers: which inbox gets what is written to each, where its carrier registration stands, and whether its texts are free to the member. Precedent: the phone numbers of Spruce and OpenPhone.
// A number belongs to one agency only. A text goes out from the number the person last wrote to, else from the agency's main number.
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { recordSetupChange } from '../../platform/setup-history.js';
import { normalizeAddress } from './people.js';

export const REGISTRATIONS = { not_started: 'Not started', pending: 'Pending', approved: 'Approved', rejected: 'Rejected' } as const;
export type Registration = keyof typeof REGISTRATIONS;
export const FREE = { yes: 'Yes', no: 'No', unknown: 'Not confirmed' } as const;
export interface TextNumber {
  id: string; agency_id: string; label: string; address: string; toll_free: boolean; queue_id: string | null; registration: Registration; free_to_member: keyof typeof FREE; /** Where the contract says so. */ free_proof: string | null;
  /** The provider itself answers STOP, START and HELP, so the product does not answer a second time. */ answers_keywords: boolean; is_main: boolean; retired_at: string | null;
}
const COLUMNS = 'id, agency_id, label, address, toll_free, queue_id, registration, free_to_member, free_proof, answers_keywords, is_main, retired_at';
export const isTollFree = (address: string): boolean => /^\+18(?:00|33|44|55|66|77|88)/.test(address);

export const textNumbers = (agencyId: string) => query<TextNumber>(`select ${COLUMNS} from msg_number where agency_id = $1 and retired_at is null order by is_main desc, label`, [agencyId]);
/** The number that was written to, whichever agency has it. */
export async function numberAt(to: string | null | undefined): Promise<TextNumber | null> {
  const address = normalizeAddress('sms', to ?? null); if (!address) return null;
  return (await query<TextNumber>(`select ${COLUMNS} from msg_number where address = $1 and retired_at is null`, [address]))[0] ?? null;
}
/** The number a text to this person leaves from. Null: the agency has recorded none, and the connection's own number is used. */
export async function numberFor(agencyId: string, address: string | null): Promise<TextNumber | null> {
  const all = await textNumbers(agencyId); if (all.length < 2 || !address) return all[0] ?? null;
  const [last] = await query<{ to_address: string }>(`select m.to_address from msg_message m where m.agency_id = $1 and m.channel = 'sms' and m.direction = 'in' and m.from_address = $2 and m.to_address = any($3::text[]) order by m.created_at desc limit 1`, [agencyId, address, all.map((n) => n.address)]);
  return all.find((n) => n.address === last?.to_address) ?? all[0]!;
}

const mayManage = (ctx: Ctx) => { if (!ctx.can('setup.integrations') && !ctx.can('setup.agency')) throw forbidden('Your role cannot change texting numbers.'); };
const known = (n: TextNumber) => ({ label: n.label, address: n.address, queue_id: n.queue_id, registration: n.registration, free_to_member: n.free_to_member, free_proof: n.free_proof, answers_keywords: n.answers_keywords, is_main: n.is_main });

export interface NumberInput { id?: string | null; label: string; address: string; queue_id?: string | null; registration: Registration; free_to_member: keyof typeof FREE; free_proof?: string | null; answers_keywords?: boolean; is_main?: boolean }
export async function saveNumber(ctx: Ctx, input: NumberInput): Promise<TextNumber> {
  mayManage(ctx); const agencyId = ctx.agency.id; const address = normalizeAddress('sms', input.address); if (!address) throw fieldError('address', 'Enter a 10-digit US phone number.');
  const proof = input.free_proof?.trim() || null; if (input.free_to_member === 'yes' && !proof) throw fieldError('free_proof', 'Say where the contract with the provider covers this.');
  if (input.queue_id && !(await query(`select 1 from o_message_queue where agency_id = $1 and id = $2 and deleted_at is null and coalesce(active, true)`, [agencyId, input.queue_id])).length) throw fieldError('queue_id', 'Choose a team inbox that is in use.');
  const taken = await numberAt(address); if (taken && taken.id !== input.id) throw fieldError('address', taken.agency_id === agencyId ? `This number is already here as “${taken.label}”.` : 'This number is already in use. Contact SupportSync if it is yours.');
  const before = input.id ? (await textNumbers(agencyId)).find((n) => n.id === input.id) : undefined; if (input.id && !before) throw notFound('Texting number');
  const others = (await textNumbers(agencyId)).filter((n) => n.id !== input.id); const main = !others.length || input.is_main === true || (before?.is_main === true && !others.some((n) => n.is_main));
  if (before?.is_main && input.is_main === false && others.length) throw fieldError('is_main', 'Choose another number as the main one instead.');
  const saved = await transaction(async (q) => {
    if (main) await q(`update msg_number set is_main = false, updated_at = $2 where agency_id = $1 and is_main`, [agencyId, now()]);
    const values = [agencyId, input.label.trim(), address, isTollFree(address), input.queue_id ?? null, input.registration, input.free_to_member, proof, input.answers_keywords === true, main, ctx.user.id, now()];
    const [row] = before
      ? await q<TextNumber>(`update msg_number set label = $2, address = $3, toll_free = $4, queue_id = $5, registration = $6, free_to_member = $7, free_proof = $8, answers_keywords = $9, is_main = $10, updated_by = $11, updated_at = $12 where agency_id = $1 and id = $13 returning ${COLUMNS}`, [...values, before.id])
      : await q<TextNumber>(`insert into msg_number (agency_id, label, address, toll_free, queue_id, registration, free_to_member, free_proof, answers_keywords, is_main, updated_by, updated_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) returning ${COLUMNS}`, values);
    return row!;
  });
  await recordSetupChange(ctx, { kind: 'messaging', item: `number:${saved.id}`, label: `Texting number ${saved.label}`, before: before ? known(before) : null, after: known(saved) });
  await audit({ agencyId, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `${before ? 'Changed' : 'Added'} the texting number ${saved.label}`, ip: ctx.ip }); return saved;
}
/** A retired number no longer sends or takes texts. What was written stays in its conversations, and another agency may add the number later. */
export async function retireNumber(ctx: Ctx, id: string): Promise<{ ok: true }> {
  mayManage(ctx); const all = await textNumbers(ctx.agency.id); const n = all.find((x) => x.id === id); if (!n) throw notFound('Texting number'); if (n.is_main && all.length > 1) throw conflict('Choose another main number first.');
  await query(`update msg_number set retired_at = $3, is_main = false, updated_by = $4, updated_at = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, id, now(), ctx.user.id]);
  await recordSetupChange(ctx, { kind: 'messaging', item: `number:${id}`, label: `Texting number ${n.label}`, before: known(n), after: null });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Retired the texting number ${n.label}`, ip: ctx.ip }); return { ok: true };
}
/** Once: the one number that agencies had among their sending rules becomes their main number here. The same number at two agencies stays with the first. */
export async function moveNumbers(): Promise<void> {
  for (const a of await query<{ id: string; number: string }>(`select id, settings->'messaging'->>'smsNumber' as number from agency where settings->'messaging' ? 'smsNumber' order by created_at`)) {
    const address = normalizeAddress('sms', a.number);
    if (address) await query(`insert into msg_number (agency_id, label, address, toll_free, registration, free_to_member, answers_keywords, is_main, created_at, updated_at) values ($1,'Main number',$2,$3,'not_started','unknown',false,not exists (select 1 from msg_number where agency_id = $1 and is_main),$4,$4) on conflict do nothing`, [a.id, address, isTollFree(address), now()]);
    await query(`update agency set settings = settings #- '{messaging,smsNumber}' where id = $1`, [a.id]);
  }
}
