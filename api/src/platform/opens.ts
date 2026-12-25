// Whether somebody else could open a record with their own access. Work is handed only to a person who can open what it is about, so whoever gives out a task, an approval or a mention by itself asks here first.
import { visibleIds } from './engine.js';

export async function opensRecord(agencyId: string, userId: string, object: string, id: string): Promise<boolean> {
  const { ctxForUser } = await import('../modules/reports/store.js'); const theirs = await ctxForUser(agencyId, userId);
  return Boolean(theirs?.can(`${object}.view`)) && (await visibleIds(theirs!, object, [id])).has(id);
}
