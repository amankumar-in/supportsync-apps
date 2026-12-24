// A new edition in use is told to whoever it touches (TELE-150): the people who were given an answer that cited the old one, and the staff whose role, plan or program the
// document is about. The notice names the document and the day, nothing of a conversation or a member. A document for everybody (no role, plan or program) is told to its readers only.
import { across, inAgency } from '../../db/scope.js';
import { query, queryAs } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';
import { dayIn, DEFAULT_ZONE } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { usDay } from '../../lib/words.js';
import { ECM_TYPES } from '../casework/program-rules.js';
import { notify } from '../clinical/common.js';
import { systemCtxFor } from '../workflow/store.js';

// Editions that were in use before this column existed count as told.
registerDdl(`alter table guidance_source add column if not exists told_at timestamptz default '2026-12-24T00:00:00Z'`, `alter table guidance_source alter column told_at drop default`);

/** The library's own names of programs, as program types and as roles that work with them. */
const TYPES: Record<string, readonly string[]> = { ecm: ECM_TYPES, cs: ['cs'], foster: ['foster'], behavioral_health: ['bh'] }; const ROLES: Record<string, string[]> = { billing: ['billing_specialist'], privacy: ['privacy_officer'] };
interface Changed { id: string; key: string; title: string; edition: string; plan: string | null; programs: string[]; roles: string[]; link_only: boolean }

async function affected(s: Changed): Promise<Array<{ agency_id: string; user_id: string }>> {
  if (!s.roles.length && !s.programs.length && !s.plan) return [];
  const types = s.programs.flatMap((p) => TYPES[p] ?? []); const roles = [...s.roles, ...s.programs.flatMap((p) => ROLES[p] ?? [])]; const cases = !s.roles.length && (types.length > 0 || !s.programs.length);
  return query(
    `select m.agency_id, m.user_id from membership m
      where m.status = 'active' and ($1::text is null or exists (select 1 from o_payer y where y.agency_id = m.agency_id and y.deleted_at is null and y.name = $1))
        and (held_role_keys(m.agency_id, m.user_id) && $2::text[]
          or $3 and exists (select 1 from o_episode e left join o_program p on p.id = e.program_id left join o_payer y on y.id = e.payer_id where e.agency_id = m.agency_id and e.deleted_at is null and e.stage in ('referral', 'outreach', 'enrolled', 'closing')
            and m.user_id in (e.care_manager_id, e.backup_care_manager_id, e.supervisor_id) and ($1::text is null or y.name = $1) and (cardinality($4::text[]) = 0 or p.type = any($4::text[]))))`, [s.plan, roles, cases, types]);
}

/** Tells every change that was not told yet, once. Run after an Operator puts an edition in use, and by the jobs for editions that start on a later day. */
export async function tellChanges(): Promise<number> {
  // Whether there is anything new is asked where no agency can be read.
  if (!(await queryAs('shared-data', `select 1 from guidance_source where status = 'active' and told_at is null limit 1`)).length) return 0;
  return across('jobs', async () => {
    // A first edition replaces nothing: it is marked and nobody is told.
    const fresh = await query<Changed>(`update guidance_source set told_at = $1 where status = 'active' and told_at is null returning id, key, title, edition, plan, programs, roles, link_only`, [now()]); let told = 0;
    for (const s of fresh) {
      const [old] = await query<{ id: string }>(`select id from guidance_source where key = $1 and id <> $2 and status = 'retired' order by retired_at desc nulls last limit 1`, [s.key, s.id]); if (!old) continue;
      const readers = await query<{ agency_id: string; user_id: string }>(
        `select distinct c.agency_id, c.user_id from assistant_message m join assistant_conversation c on c.id = m.conversation_id where c.deleted_at is null and m.message->>'role' = 'assistant' and m.message->>'content' like $1`, [`%/documents/guidance/${old.id}%`]);
      const cited = new Set(readers.map((r) => `${r.agency_id} ${r.user_id}`)); const all = [...readers, ...(await affected(s)).filter((r) => !cited.has(`${r.agency_id} ${r.user_id}`))]; const agencies = new Map<string, AgencyRow | undefined>(); const link = s.link_only ? undefined : `/documents/guidance/${s.id}`;
      for (const r of all) {
        if (!agencies.has(r.agency_id)) agencies.set(r.agency_id, (await query<AgencyRow>(`select * from agency where id = $1`, [r.agency_id]))[0]); const agency = agencies.get(r.agency_id); if (!agency) continue; const day = usDay(dayIn(agency.timezone || DEFAULT_ZONE, now()));
        const [title, body] = cited.has(`${r.agency_id} ${r.user_id}`) ? [`The source for an answer changed on ${day}`, `${s.title} has a new edition, ${s.edition}. Ask again before you rely on the earlier answer.`] : [`A rule document changed on ${day}`, `${s.title} has a new edition, ${s.edition}.`];
        await inAgency(r.agency_id, async () => notify(await systemCtxFor(agency), r.user_id, title, body, link)); told += 1;
      }
    }
    return told;
  });
}
