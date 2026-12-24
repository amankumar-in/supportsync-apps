// Every call, email, meeting and note on leads, contacts, organizations and opportunities in one list, with its own filters,
// like the activity index pages of HubSpot (SCRM-001). Only entries of records the person may open are listed.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { defineAction } from '../../platform/actions.js';
import { visibleNames } from '../../platform/engine.js';
import { mayClear, readable } from './contact-log.js';

const OBJECTS = ['lead', 'contact', 'organization', 'opportunity'] as const;
const TYPES = ['call', 'email', 'meeting', 'note', 'sms', 'visit', 'letter', 'fax', 'presentation'] as const;
/** The newest entries looked through. Older ones are on their record. */
const MOST = 2000;

defineAction({
  name: 'list_crm_activities', title: 'List CRM activities', effect: 'read', permission: [],
  description: 'Calls, emails, meetings, notes and texts on leads, contacts, organizations and opportunities, newest first.',
  input: z.object({
    type: z.enum(TYPES).optional().describe('Only this kind.'), mine: z.boolean().optional().describe('Only the ones this person entered.'),
    from: z.iso.date().optional().describe('From this day.'), to: z.iso.date().optional().describe('To this day.'), q: z.string().trim().max(100).optional().describe('Words in the subject or text.'),
    page: z.number().int().min(1).default(1).describe('Page, 50 each.'),
  }),
  run: async (ctx, i) => {
    const allowed = OBJECTS.filter((o) => ctx.can(`${o}.view`));
    const params: unknown[] = [ctx.agency.id, allowed]; const p = (v: unknown) => `$${params.push(v)}`;
    const where = [`a.agency_id = $1`, `a.object = any($2::text[])`, `a.deleted_at is null`];
    if (i.type) where.push(`a.type = ${p(i.type)}`);
    if (i.mine) where.push(`a.user_id = ${p(ctx.user.id)}`);
    if (i.from) where.push(`agency_day($1, a.occurred_at) >= ${p(i.from)}::date`);
    if (i.to) where.push(`agency_day($1, a.occurred_at) <= ${p(i.to)}::date`);
    const rows = await query<{ id: string; object: string; record_id: string; type: string; subject: string | null; body: string | null; meta: Record<string, unknown> | null; occurred_at: Date; user_id: string | null; user_name: string | null }>(
      `select a.id, a.object, a.record_id, a.type, a.subject, a.body, a.meta, a.occurred_at, a.user_id, u.name as user_name from activity a left join "user" u on u.id = a.user_id where ${where.join(' and ')} order by a.occurred_at desc limit ${MOST}`, params);
    const names = new Map<string, string>();
    for (const o of allowed) for (const [k, v] of await visibleNames(ctx, o, [...new Set(rows.filter((r) => r.object === o).map((r) => r.record_id))])) names.set(k, v);
    const may = await mayClear(ctx); const words = i.q?.toLowerCase();
    // A note held for the privacy officer is read, and searched, only by its writer and by them.
    const found = rows.filter((r) => names.has(r.record_id)).map((r) => readable(ctx, may, r)).filter((r) => !words || `${r.subject ?? ''} ${r.body ?? ''} ${names.get(r.record_id)}`.toLowerCase().includes(words));
    const counts: Record<string, number> = {}; for (const r of found) counts[r.type] = (counts[r.type] ?? 0) + 1;
    return {
      total: found.length, cut: rows.length === MOST, counts,
      entries: found.slice((i.page - 1) * 50, i.page * 50).map((r) => ({ id: r.id, object: r.object, record_id: r.record_id, record: names.get(r.record_id)!, type: r.type, subject: r.subject, text: r.body ? String(r.body).slice(0, 200) : null, outcome: (r.meta?.outcome as string | undefined) ?? null, occurred_at: r.occurred_at, by: r.user_name })),
    };
  },
});
