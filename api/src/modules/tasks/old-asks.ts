import { query } from '../../db/client.js';

/** Tasks to ask about a step of the care plan, made before 28 Dec 2026, said where the step came from (“From your care plan”) and not what to ask. Runs at start and finds nothing afterwards. */
export async function nameOldAsks(): Promise<void> {
  await query(`update o_task t set subject = 'Ask about “' || regexp_replace(left(btrim(p.question), 160), '\\.$', '') || '”' from portal_todo p
    where p.agency_id = t.agency_id and t.source_key = 'todo:' || p.id || ':ask' and p.source_key is not null and btrim(coalesce(p.question, '')) <> '' and t.subject like 'Ask %: “' || p.title || '”' and t.deleted_at is null`);
}
