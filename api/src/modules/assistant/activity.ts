// The log of what the assistant did, for people who may read the audit trail (PLAT-263, PLAT-264).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { defineAction } from '../../platform/actions.js';
import { featureOf } from '../ai/gate.js';
import { AI_FEATURES } from '../platform-console/switches.js';

/** The feature a request is counted under, the same names as the off switches (TELE-252). */
export const usedFor = (kind: string | null): string => AI_FEATURES[featureOf(kind ?? 'assistant')][0];

defineAction({
  name: 'get_assistant_activity', title: 'Get assistant activity', effect: 'read', permission: ['audit.view'], description: 'Each request to the assistant: who asked, when, the model, how it ended and the steps it took. The words of a conversation stay with the person.',
  input: z.object({ user_id: z.string().max(80).nullable().optional().describe('Only this person.'), days: z.number().int().min(1).max(365).default(30).describe('How many days back.'), page: z.number().int().min(1).default(1).describe('Page, 50 at a time.') }),
  run: async (ctx, i) => {
    const args = [ctx.agency.id, new Date(now().getTime() - i.days * 86_400_000), i.user_id ?? null]; const where = `r.agency_id = $1 and r.started_at > $2 and ($3::text is null or r.user_id = $3)`;
    const runs = await query(`select r.id, case when r.user_id = 'captions' or r.user_id like 'visit:%' then 'Session guest' else u.name end as person, r.role_key, r.started_at, r.ended_at, r.status, r.kind, r.model, r.config, r.input_tokens + r.output_tokens as tokens, (select coalesce(jsonb_agg(jsonb_build_object('title', s.title, 'effect', s.effect, 'status', s.status, 'at', s.created_at) order by s.created_at), '[]') from assistant_step s where s.run_id = r.id) as steps from assistant_run r left join "user" u on u.id = r.user_id where ${where} order by r.started_at desc limit 50 offset ${(i.page - 1) * 50}`, args);
    const [t] = await query<{ n: number }>(`select count(*)::int as n from assistant_run r where ${where}`, args); return { runs: runs.map((r) => ({ ...r, used_for: usedFor(r.kind as string | null) })), total: t!.n };
  },
});
