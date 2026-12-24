// A lead, a contact or an activity written where there is no signal (SCRM-207): somebody met at a health fair or in a partner's lobby. It waits in the one offline outbox
// (modules/offline) and runs the same save as the screen, once. Precedent: the offline records of the leading CRM's phone app.
import { z } from 'zod';
import { addActivity } from '../../platform/routes.js';
import { createRecord } from '../../platform/engine.js';
import { registerOfflineKind } from '../offline/items.js';

const words = (max: number) => z.string().trim().max(max).nullish();
const person = { first_name: z.string().trim().min(1).max(200), phone: words(40), email: words(200), note: words(10_000) };
const given = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''));

for (const [object, label, shape] of [
  ['lead', 'lead', { ...person, last_name: words(200), company: words(200), source: z.string().max(60) }],
  ['contact', 'contact', { ...person, last_name: z.string().trim().min(1).max(200), job_title: words(200) }],
] as const) {
  registerOfflineKind({
    key: object, label, member: async () => null, input: z.object(shape),
    run: async (ctx, { note, ...data }, at) => {
      // A company makes the lead a partner: the field stands on that type only.
      const saved = await createRecord(ctx, object, given({ ...data, ...('company' in data && data.company ? { type: 'partner' } : {}) }));
      if (note) await addActivity(ctx, object, saved.id, { type: 'note', body: note, occurredAt: at.madeAt.toISOString() });
      return { object, id: saved.id };
    },
  });
}

registerOfflineKind({
  key: 'activity', label: 'activity', member: async () => null,
  input: z.object({ object: z.enum(['lead', 'contact', 'organization', 'opportunity']), record_id: z.uuid(), type: z.enum(['note', 'call', 'email', 'meeting']), subject: words(300), body: words(50_000), occurredAt: z.iso.datetime().optional() }),
  run: async (ctx, { object, record_id, occurredAt, ...entry }, at) => {
    await addActivity(ctx, object, record_id, { ...entry, occurredAt: occurredAt ?? at.madeAt.toISOString() });
    return { object, id: record_id };
  },
});
