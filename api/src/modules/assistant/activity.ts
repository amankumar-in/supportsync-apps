// The log of what the AI did, for people who may read the audit trail (PLAT-263, PLAT-264). An entry about a member shows only to somebody who may open that member.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { openSql, visibleNames } from '../../platform/engine.js';
import { DRAFT_WORDS } from '../ai/activity-draft-words.js';
import { featureOf } from '../ai/gate.js';
import type { Source } from '../ai/log.js';
import { AI_FEATURES } from '../platform-console/switches.js';

/** The feature a request is counted under, the same names as the off switches (TELE-252). */
export const usedFor = (kind: string | null): string => AI_FEATURES[featureOf(kind ?? 'assistant')][0];
/** Every member the request read is one this person may open. */
const openRuns = (ctx: Ctx, p: (v: unknown) => string): string => (ctx.can('member.view') ? `not exists (select 1 from unnest(r.members) x(id) where not (${openSql(ctx, 'member', 'x.id', p)}))` : `r.members = '{}'`);

interface Row { id: string; person: string | null; role: string | null; kind: string | null; members: string[]; sources: Source[]; draft_status: string | null; draft_by: string | null }
defineAction({
  name: 'get_assistant_activity', title: 'Get assistant activity', effect: 'read', permission: ['audit.view'],
  description: 'Each request to the AI: who asked and in which role, for which member, health plan and program, the rules that were read and cited, the version, how it ended, the steps it took and what became of the draft. The words of a conversation stay with the person.',
  input: z.object({ user_id: z.string().max(80).nullable().optional().describe('Only this person.'), days: z.number().int().min(1).max(365).default(30).describe('How many days back.'), page: z.number().int().min(1).default(1).describe('Page, 50 at a time.') }),
  run: async (ctx, i) => {
    const args: unknown[] = [ctx.agency.id, new Date(now().getTime() - i.days * 86_400_000), i.user_id ?? null];
    const where = `r.agency_id = $1 and r.started_at > $2 and ($3::text is null or r.user_id = $3) and ${openRuns(ctx, (v) => `$${args.push(v)}`)}`;
    const runs = await query<Row>(
      `select r.id, case when r.user_id = 'captions' or r.user_id like 'visit:%' then 'Session guest' else u.name end as person, case when r.role_key = 'visit' then null else coalesce(o.name, r.role_key) end as role,
         r.started_at, r.ended_at, coalesce(r.outcome, case r.status when 'done' then 'answered' else r.status end) as outcome, r.kind, r.model, r.config, r.knowledge, r.cells, r.sources, r.members, r.restricted, r.input_tokens + r.output_tokens as tokens,
         coalesce(d.status, v.status) as draft_status, coalesce(d.decided_by_name, v.decided_by_name) as draft_by,
         (select coalesce(jsonb_agg(jsonb_build_object('title', s.title, 'effect', s.effect, 'status', s.status, 'at', s.created_at) order by s.created_at), '[]') from assistant_step s where s.run_id = r.id) as steps
       from assistant_run r left join "user" u on u.id = r.user_id left join role o on o.agency_id = r.agency_id and o.key = r.role_key
         left join ai_draft d on r.draft_type = 'ai_draft' and d.id = r.draft_id and d.agency_id = r.agency_id left join visit_scribe v on r.draft_type = 'visit_scribe' and v.id = r.draft_id and v.agency_id = r.agency_id
       where ${where} order by r.started_at desc limit 50 offset ${(i.page - 1) * 50}`, args);
    const [t] = await query<{ n: number }>(`select count(*)::int as n from assistant_run r where ${where}`, args);
    const one = (r: Row) => (r.members.length === 1 ? r.members[0]! : null); const names = await visibleNames(ctx, 'member', [...new Set(runs.flatMap((r) => one(r) ?? []))]);
    const ids = [...new Set(runs.flatMap((r) => r.sources.map((s) => s.source_id)))];
    const titles = new Map((ids.length ? await query<{ id: string; title: string }>(`select id::text, title from guidance_source where id = any($1::uuid[]) union all select id::text, title from o_policy where agency_id = $2 and id = any($1::uuid[])`, [ids, ctx.agency.id]) : []).map((s) => [s.id, s.title]));
    return {
      runs: runs.map(({ members, sources, draft_status, draft_by, ...r }) => ({
        ...r, used_for: usedFor(r.kind), member: members.length === 1 ? { id: members[0]!, name: names.get(members[0]!) ?? '' } : null, members: members.length,
        sources: sources.map((s) => ({ title: titles.get(s.source_id) ?? 'Document no longer on file', page: s.page, cited: s.cited })), draft: draft_status ? { status: DRAFT_WORDS[draft_status] ?? draft_status, by: draft_by } : null,
      })), total: t!.n,
    };
  },
});
