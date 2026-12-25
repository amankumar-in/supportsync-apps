// What a start remembers of its long steps: for which edition of their code they were done. It lies in the database it speaks of, so a restored backup knows its own state, and it goes when a statement about tables runs again (schema-made.ts).
import { queryAs } from './client.js';

export async function startMark(key: string, set?: string): Promise<string | null> {
  if (set !== undefined) { await queryAs('start-up', `insert into start_mark (key, mark, at) values ($1, $2, clock_timestamp()) on conflict (key) do update set mark = excluded.mark, at = excluded.at`, [key, set]); return set; }
  return (await queryAs<{ mark: string }>('start-up', `select mark from start_mark where key = $1`, [key]))[0]?.mark ?? null;
}
