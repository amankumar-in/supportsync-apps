// The answer to "why do you open this restricted record" (platform/opening-reason.ts).
import { z } from 'zod';
import { forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import { giveReason } from '../../platform/opening-reason.js';
import { assistantScope } from '../assistant/scope.js';

defineAction({
  name: 'give_opening_reason', title: 'Give a reason to open a restricted record', effect: 'final', permission: ['member.view'], description: 'Records why you open one restricted record. It then opens for 30 minutes, and the reason stands in the audit trail.',
  input: z.object({ object: z.string().min(1).max(60).describe('The record type.'), record_id: z.uuid().describe('The record.'), reason: z.string({ error: 'Reason is required.' }).min(1, 'Reason is required.').max(80).describe('A value from the list of reasons for opening restricted records.'), details: z.string().trim().max(500).nullish().describe('More about the reason.') }),
  run: async (ctx, i) => {
    if (assistantScope()) throw forbidden('A person gives the reason, never the assistant.');
    const reason = (await picklistOptions(ctx.agency.id, 'restricted_open_reason')).find((o) => o.value === i.reason && o.active !== false); if (!reason) throw fieldError('reason', 'Reason: choose one from the list.');
    // The same "not found" for a record that is not there and one this person may not open.
    await getRecord(ctx, i.object, i.record_id); await giveReason(ctx, i.object, i.record_id, [reason.label, i.details].filter(Boolean).join('. ')); return { ok: true };
  },
});
