// One request for several services. The plan decides, authorizes and follows each Community Supports service on its own, so each gets a referral, a case and a closed loop of
// its own (PROG-136). The person, the referrer and the dates are copied; the decision and the statuses are not.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord } from '../../platform/engine.js';
import { openTags } from '../../db/scope.js';
import { planService } from '../programs/services-list.js';

const COPIED = ['direction', 'urgency', 'program_id', 'payer_id', 'received_at', 'referral_date', 'origin', 'arrived_by', 'source_organization_id', 'source_contact_id', 'referrer_name', 'referrer_title', 'referrer_npi', 'referrer_phone', 'referrer_email', 'referrer_relationship', 'referrer_kind', 'referrer_contracted', 'referral_type',
  'member_id', 'person_first_name', 'person_last_name', 'person_dob', 'person_cin', 'person_phone', 'person_phone_unknown', 'person_address', 'person_county', 'person_language', 'populations', 'reason', 'needs', 'member_aware', 'guardian_consent', 'owner_id', 'backup_owner_id', 'needs_authorization'];

defineAction({
  name: 'add_service_referrals', title: 'Add referrals for other services', effect: 'change', permission: ['referral.create'],
  description: 'The same request also asks for other services: adds one referral for each, with the person and the referrer copied. The health plan decides and follows each service on its own.',
  input: z.object({ referral_id: z.uuid().describe('The referral that came in.'), services: z.array(z.string().max(60)).min(1, 'Services is required.').max(16).describe('The other services asked for, by their keys.') }),
  run: async (ctx: Ctx, i: { referral_id: string; services: string[] }) => {
    const r = await getRecord(ctx, 'referral', i.referral_id); if (!r.service_key) throw conflict('Choose the service of this referral first.');
    const own = planService(r.service_key)?.program; const wanted = [...new Set(i.services)]; if (wanted.some((k) => !planService(k) || planService(k)!.program !== own)) throw fieldError('services', 'Choose services of the same program.');
    const root = String(r.same_request_id ?? r.id);
    const have = new Set((await query<{ key: string }>(`select service_key as key from o_referral where agency_id = $1 and deleted_at is null and (id = $2 or same_request_id = $2) and status <> 'duplicate'`, [ctx.agency.id, root])).map((x) => x.key));
    const twice = wanted.filter((k) => have.has(k)); if (twice.length) throw fieldError('services', `This request already has a referral for ${twice.map((k) => planService(k)!.label).join(', ')}.`);
    const made: Array<{ id: string; number: string; service: string }> = [];
    const values = Object.fromEntries(COPIED.filter((k) => r[k] !== null && r[k] !== undefined).map((k) => [k, r[k]]));
    const make = async () => { for (const key of wanted) { const x = await createRecord(ctx, 'referral', { ...values, service_key: key, same_request_id: root, status: 'new', ...(r.sensitive_tags ? { sensitive_tags: r.sensitive_tags } : {}) }, { system: true, reason: `Asked for together with ${String(r.number)}` }); made.push({ id: String(x.id), number: String(x.number), service: planService(key)!.label }); } };
    await (r.sensitive_tags ? openTags('inherit', make) : make());
    return { referrals: made, message: `${count(made.length, 'referral')} added` };
  },
});
defineAction({
  name: 'list_request_services', title: 'View services of the same request', effect: 'read', permission: ['referral.view'], description: 'The referrals that came with the same request, one for each service, and where each stands.',
  input: z.object({ referral_id: z.uuid().describe('Any referral of the request.') }),
  run: async (ctx: Ctx, i: { referral_id: string }) => {
    const r = await getRecord(ctx, 'referral', i.referral_id); const root = String(r.same_request_id ?? r.id);
    const ids = (await query<{ id: string }>(`select id from o_referral where agency_id = $1 and deleted_at is null and (id = $2 or same_request_id = $2) and id <> $3 order by created_at`, [ctx.agency.id, root, i.referral_id])).map((x) => x.id);
    // Opened one by one, so that nobody sees a referral here that they may not open.
    const list = await Promise.all(ids.map((id) => getRecord(ctx, 'referral', id).then((x) => ({ id, number: String(x.number), service: planService(x.service_key)?.label ?? 'No service', status: String(x.status), loop_status: (x.loop_status as string | null) ?? null }), () => null)));
    return { referrals: list.filter((x) => x !== null) };
  },
});
