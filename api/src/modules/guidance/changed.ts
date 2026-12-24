// Whoever was given an answer that cited an edition is told when another takes its place (TELE-150). The notice names the
// document and the day, nothing of the conversation.
import { query } from '../../db/client.js';
import type { AgencyRow } from '../../lib/context.js';
import { usDay } from '../../lib/words.js';
import { notify } from '../clinical/common.js';
import { systemCtxFor } from '../workflow/store.js';

/** The editions in use that the given one would replace. */
export const replacedBy = async (id: string): Promise<string[]> => (await query<{ id: string }>(`select a.id from guidance_source n join guidance_source a on a.key = n.key and a.status = 'active' and a.id <> n.id where n.id = $1`, [id])).map((r) => r.id);

export async function tellReaders(replaced: string[], title: string, on: string): Promise<number> {
  if (!replaced.length) return 0;
  const readers = await query<{ agency_id: string; user_id: string }>(
    `select distinct c.agency_id, c.user_id from assistant_message m join assistant_conversation c on c.id = m.conversation_id where c.deleted_at is null and m.message->>'role' = 'assistant' and m.message->>'content' like any($1::text[])`,
    [replaced.map((id) => `%/documents/guidance/${id}%`)]);
  for (const r of readers) {
    const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [r.agency_id]); if (!agency) continue;
    await notify(await systemCtxFor(agency), r.user_id, `The source of an answer changed on ${usDay(on)}`, `${title} has a new edition. Ask again before you rely on the earlier answer.`);
  }
  return readers.length;
}
