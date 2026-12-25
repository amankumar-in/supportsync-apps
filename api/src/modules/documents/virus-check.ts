// What the administrator hears about the virus check: a file in which something was found, and a check that does not work.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { scopeNow } from '../../db/scope.js';
import { closeTask, createTask, notify, said, type Said } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';

const PAGE = '/admin/documents?tab=stopped';
const administrators = async (agencyId: string) => (await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and 'setup.customize' = any(held_permissions(m.agency_id, m.user_id)) order by m.created_at`, [agencyId])).map((a) => a.user_id);
async function ask(agencyId: string, key: string, words: Said, title: string): Promise<void> {
  const ctx = await systemCtx(agencyId); const [first, ...others] = await administrators(agencyId); if (!first) return;
  if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [agencyId, key])).length) return;
  await createTask(ctx, { ...said(words), assignee_id: first, due_date: agencyToday(ctx), priority: 'high', source: 'Documents', source_key: key });
  for (const id of others) await notify(ctx, id, title, '', PAGE);
}
export const tellOfVirus = (agencyId: string, id: string) => ask(agencyId, `virus_file:${id}`, ['Check a file that did not pass the virus check', 'Check a blocked file'], 'A file with a virus was stopped');
export const virusHandled = async (agencyId: string, id: string) => closeTask(await systemCtx(agencyId), `virus_file:${id}`);

const FAILING = 'virus_check:failing';
/** The file is gone, and its line on the list says so: the person was told to send it again. */
export async function checkFailed(agencyId: string, file: { name?: string; sha256: string; size: number }, scanner: string): Promise<void> {
  await query(`insert into doc_quarantine (agency_id, name, sha256, size, found, scanner, sent_by, at, removed_at) values ($1,$2,$3,$4,null,$5,$6,$7,$7)`, [agencyId, file.name ?? null, file.sha256, file.size, scanner, scopeNow()?.user ?? null, now()]);
  await ask(agencyId, FAILING, ['Get the virus check working: files cannot be uploaded', 'Get the virus check working'], 'Files cannot be uploaded: the virus check is not working');
}
/** The next file that is checked closes the task. */
export async function checkWorks(agencyId: string): Promise<void> {
  if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [agencyId, FAILING])).length) await closeTask(await systemCtx(agencyId), FAILING);
}
