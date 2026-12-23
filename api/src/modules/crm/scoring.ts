// Lead scores: points for what a lead says and does, with every line shown on the record. For organizations that ask to work together it
// helps to call the right one first. For people asking for care it is off, and can only use facts that say nothing about health or who they are.
// A score sorts a list. It never closes a lead, changes its status or refuses anyone.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, onRecordEvent, picklistOptions, resolveObject } from '../../platform/engine.js';

export interface ScoreRule { kind: 'field' | 'event'; field?: string | null; value?: string | null; event?: string | null; points: number }
export interface Scoring { partner: { on: boolean; rules: ScoreRule[] }; member: { on: boolean; rules: ScoreRule[] } }
export const EVENTS: Record<string, string> = { form_sent: 'Sent a form', wrote: 'Wrote to us', reached: 'Was reached', meeting_booked: 'Booked a meeting', meeting_held: 'Came to a meeting' };
/** For a person asking for care only these. Health, needs, disability, age, language, plan and address are not on the list, and custom fields never are. */
export const MEMBER_FIELDS = ['source', 'rating', 'campaign_id', 'referred_by_org_id', 'preferred_contact', 'phone', 'email'];
const PARTNER_FIELDS = [...MEMBER_FIELDS, 'company', 'job_title', 'interests', 'county', 'city'];
export const DEFAULT_SCORING: Scoring = {
  partner: { on: true, rules: [{ kind: 'field', field: 'company', value: null, points: 10 }, { kind: 'field', field: 'email', value: null, points: 5 }, { kind: 'field', field: 'referred_by_org_id', value: null, points: 10 }, { kind: 'event', event: 'form_sent', points: 10 }, { kind: 'event', event: 'wrote', points: 15 }, { kind: 'event', event: 'meeting_booked', points: 25 }, { kind: 'event', event: 'meeting_held', points: 20 }] },
  member: { on: false, rules: [] },
};
export const scoringOf = (settings: Record<string, unknown> | null | undefined): Scoring => ({ ...DEFAULT_SCORING, ...((settings?.crm as { scoring?: Partial<Scoring> } | undefined)?.scoring ?? {}) });

const filled = (v: unknown) => !(v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length));
/** The lines that count, for one lead. Pure. */
export function scoreLines(rules: ScoreRule[], lead: Record<string, unknown>, events: Set<string>): Array<{ rule: number; points: number }> {
  return rules.flatMap((r, i) => {
    const v = r.field ? lead[r.field] : null;
    const hit = r.kind === 'event' ? events.has(String(r.event)) : r.value ? (Array.isArray(v) ? v.map(String).includes(r.value) : String(v ?? '') === r.value) : filled(v);
    return hit ? [{ rule: i, points: r.points }] : [];
  });
}

async function eventsOf(agencyId: string, leadId: string): Promise<Set<string>> {
  const rows = await query<{ event: string }>(
    `select distinct case when type = 'form' then 'form_sent' when meta->>'direction' = 'in' then 'wrote' when meta->>'outcome' in ('reached', 'reached_helper', 'booked') then 'reached' end as event from activity where agency_id = $1 and object = 'lead' and record_id = $2 and deleted_at is null
     union select 'meeting_booked' from o_calendar_event where agency_id = $1 and lead_id = $2 and deleted_at is null and status not like 'cancel%'
     union select 'meeting_held' from o_calendar_event where agency_id = $1 and lead_id = $2 and deleted_at is null and status = 'completed'
     union select 'wrote' from msg_message m join msg_participant p on p.thread_id = m.thread_id where m.agency_id = $1 and p.ref_object = 'lead' and p.ref_id = $2 and m.direction = 'in' and m.deleted_at is null`, [agencyId, leadId]);
  return new Set(rows.map((r) => r.event).filter(Boolean));
}

/** Works out the score again. It is kept only to sort and filter lists; the lines are always worked out fresh. */
export async function refreshScore(agencyId: string, leadId: string): Promise<void> {
  const [row] = await query<Record<string, unknown>>(`select l.*, a.settings as agency_settings from o_lead l join agency a on a.id = l.agency_id where l.id = $1 and l.agency_id = $2`, [leadId, agencyId]); if (!row) return;
  const part = scoringOf(row.agency_settings as Record<string, unknown>)[row.type === 'partner' ? 'partner' : 'member'];
  const score = part.on && !['converted', 'unqualified', 'lost'].includes(String(row.status)) ? scoreLines(part.rules, row, await eventsOf(agencyId, leadId)).reduce((s, l) => s + l.points, 0) : null;
  await query(`update o_lead set score = $2 where id = $1 and score is distinct from $2`, [leadId, score]);
}

/** Each rule in words, for the breakdown on the record. */
async function words(ctx: Ctx, rule: ScoreRule): Promise<string> {
  if (rule.kind === 'event') return EVENTS[String(rule.event)] ?? String(rule.event);
  const field = (await resolveObject(ctx.agency.id, 'lead')).fieldMap.get(String(rule.field)); const label = field?.label ?? String(rule.field);
  if (!rule.value) return `${label} given`;
  const option = field?.picklist ? (await picklistOptions(ctx.agency.id, field.picklist)).find((o) => o.value === rule.value)?.label : null;
  return `${label}: ${option ?? rule.value}`;
}

defineAction({
  name: 'get_lead_score', title: 'Get lead score', effect: 'read', permission: ['lead.view'], description: 'The score of a lead with every line that counts toward it.', input: z.object({ lead_id: z.uuid().describe('The lead') }),
  run: async (ctx, i) => {
    const lead = await getRecord(ctx, 'lead', i.lead_id); const part = scoringOf(ctx.agency.settings)[lead.type === 'partner' ? 'partner' : 'member'];
    if (!part.on) return { on: false, total: null, lines: [] };
    const lines = await Promise.all(scoreLines(part.rules, lead, await eventsOf(ctx.agency.id, lead.id)).map(async (l) => ({ label: await words(ctx, part.rules[l.rule]!), points: l.points })));
    return { on: true, total: lines.reduce((s, l) => s + l.points, 0), lines };
  },
});
const rules = z.array(z.object({ kind: z.enum(['field', 'event']), field: z.string().max(80).nullable().optional(), value: z.string().max(200).nullable().optional(), event: z.string().max(40).nullable().optional(), points: z.number().int().min(-100).max(100) })).max(40);
defineAction({
  name: 'get_scoring_rules', title: 'Get lead scoring rules', effect: 'read', permission: ['setup.customize'], description: 'The points for leads, and the fields and events that can count.', input: z.object({}),
  run: async (ctx) => {
    const fields = (await resolveObject(ctx.agency.id, 'lead')).fields; const list = (keys: string[]) => keys.map((k) => fields.find((f) => f.key === k)).filter((f) => f !== undefined).map((f) => ({ key: f!.key, label: f!.label, picklist: f!.picklist ?? null }));
    return { ...scoringOf(ctx.agency.settings), fields: { partner: list(PARTNER_FIELDS), member: list(MEMBER_FIELDS) }, events: Object.entries(EVENTS).map(([key, label]) => ({ key, label })) };
  },
});
defineAction({
  name: 'save_scoring_rules', title: 'Save lead scoring rules', effect: 'change', permission: ['setup.customize'], description: 'Sets the points for partner inquiries and, if the agency wants it, for prospective members. Prospective members are never scored on health or personal traits.',
  input: z.object({ partner: z.object({ on: z.boolean(), rules }).describe('Points for organizations'), member: z.object({ on: z.boolean(), rules }).describe('Points for people asking for care. Off by default.') }),
  run: async (ctx, i) => {
    for (const [who, allowed] of [['partner', PARTNER_FIELDS], ['member', MEMBER_FIELDS]] as const) for (const r of i[who].rules) {
      if (r.kind === 'event' ? !EVENTS[String(r.event)] : !r.field) throw badRequest('Choose what each rule looks at.');
      if (r.kind === 'field' && !allowed.includes(String(r.field))) {
        const label = (await resolveObject(ctx.agency.id, 'lead')).fieldMap.get(String(r.field))?.label ?? String(r.field);
        throw fieldError(who, who === 'member' ? `${label} cannot count for prospective members. Health and personal traits are never scored.` : `${label} cannot count.`);
      }
    }
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{crm}', coalesce(settings->'crm', '{}'::jsonb) || jsonb_build_object('scoring', $2::jsonb)) where id = $1`, [ctx.agency.id, JSON.stringify(i)]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'lead', summary: 'Changed the lead scoring rules', ip: ctx.ip });
    const open = await query<{ id: string }>(`select id from o_lead where agency_id = $1 and deleted_at is null and status not in ('converted', 'unqualified', 'lost') order by created_at desc limit 5000`, [ctx.agency.id]);
    for (const l of open) await refreshScore(ctx.agency.id, l.id);
    return i;
  },
});

let installed = false;
export function installScoring(): void {
  if (installed) return; installed = true;
  onRecordEvent(async ({ ctx, object, record, type }) => {
    if (type === 'deleted') return;
    if (object === 'lead') await refreshScore(ctx.agency.id, record.id); else if (object === 'calendar_event' && record.lead_id) await refreshScore(ctx.agency.id, String(record.lead_id));
  });
}
