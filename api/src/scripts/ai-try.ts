// Tries prepared drafts on a demo copy without an AI provider: it writes down what would be sent, and answers from a file of hand-written answers. So the material of
// each case can be read, the checks run on real answers, and the drafts stand in the running demo. What the model itself would write can only be seen with a provider.
//   DEMO_DATABASE_URL=… npx tsx src/scripts/ai-try.ts <kind> <folder>
// The key of the AI provider has to be set in the environment to any word, such as stand-in: nothing is sent to a provider.
// A text that is written when somebody asks for it is a named action. Then the third part is a question to the database that names each case: who (user ID), input (JSON) and name.
//   … ai-try.ts <action> <folder> "select author_id as who, json_build_object('note_id', id) as input, number as name from o_note where …"
// The folder gets <n>-asked.txt for each question. answers.json in it is a list of { "has": ["words of the question"], "answer": { … } }; the first whose words all stand in the question is given.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AgencyRow } from '../lib/context.js';

const url = process.env.DEMO_DATABASE_URL ?? ''; const [kind, folder, cases] = process.argv.slice(2);
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !kind || !folder) { console.error('A demo copy on this computer, a kind of draft and a folder are needed.'); process.exit(1); }
Object.assign(process.env, { DATABASE_URL: url, DISABLE_JOBS: 'true', ZEPTOMAIL_TOKEN: '' });
await import('../objects/index.js');
const { buildApp } = await import('../app.js');
const { tablesDone } = await import('../platform/ddl.js');
const { across, inAgency } = await import('../db/scope.js');
const { prepareKeys } = await import('../platform/keys.js');
const { pool, query } = await import('../db/client.js');
const { setProviderFetch } = await import('../modules/assistant/provider.js');
const { prepareDrafts } = await import('../modules/ai/drafts.js');
const { DRAFT_KINDS } = await import('../modules/ai/settings.js');
if (!cases && !(kind in DRAFT_KINDS)) { console.error(`The kinds are ${Object.keys(DRAFT_KINDS).join(', ')}.`); process.exit(1); }
const app = await across('jobs', () => buildApp({ logger: false, pluginTimeout: 120_000 })); tablesDone(); await prepareKeys(); await across('jobs', () => app.ready());

mkdirSync(folder, { recursive: true }); let n = 0;
const answers = (existsSync(`${folder}/answers.json`) ? JSON.parse(readFileSync(`${folder}/answers.json`, 'utf8')) : []) as Array<{ has: string[]; answer: unknown }>;
setProviderFetch((async (_url: string, init: { body: string }) => {
  const { messages } = JSON.parse(init.body) as { messages: Array<{ role: string; content: string }> }; const asked = messages.slice(1).map((m) => `[${m.role}]\n${m.content}`).join('\n\n'); n += 1;
  writeFileSync(`${folder}/${n}-asked.txt`, asked); const found = answers.find((a) => a.has.every((w) => messages[1]!.content.includes(w)));
  if (!found) return new Response('no answer is written for this question', { status: 400 }); if (messages.length > 2) console.log(`  sent back: ${messages.at(-1)!.content.replace(/\n/g, ' ')}`);
  return new Response([`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(found.answer) } }] })}`, `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })}`, 'data: [DONE]', ''].join('\n\n'));
}) as unknown as typeof fetch);

await across('test', async () => {
  const [agency] = await query<AgencyRow>(`select * from agency where slug = 'harbor'`);
  await inAgency(agency!.id, async () => {
    if (cases) {
      const { runAction } = await import('../platform/actions.js'); const { ctxForUser } = await import('../modules/reports/store.js');
      for (const c of await query<{ who: string; input: unknown; name: string }>(cases)) { const ctx = await ctxForUser(agency!.id, c.who); const said = await runAction(ctx!, kind, c.input).then((r) => JSON.stringify(r, null, 1), (e) => `refused: ${(e as Error).message}`); console.log(`${c.name}\n  ${said.replace(/\n/g, '\n  ')}`); }
      return;
    }
    await query(`delete from ai_draft where agency_id = $1 and kind = $2`, [agency!.id, kind]);
    // A round takes a few at a time: go on until one brings nothing new.
    for (let had = -1; ;) { const [c] = await query<{ n: number }>(`select count(*)::int as n from ai_draft where agency_id = $1 and kind = $2`, [agency!.id, kind]); if (c!.n === had) break; had = c!.n; await prepareDrafts(agency!, [kind as never]).catch((e) => console.error(e)); }
    const rows = await query<{ status: string; title: string | null; made_from: string | null; content: unknown; who: string; member: string | null }>(`select d.status, d.title, d.made_from, d.content, u.name as who, m.first_name || ' ' || m.last_name as member from ai_draft d join "user" u on u.id = d.owner_id left join o_member m on m.id = d.member_id where d.agency_id = $1 and d.kind = $2 order by d.created_at`, [agency!.id, kind]);
    for (const r of rows) console.log(`${r.status.padEnd(8)} ${r.member ?? ''} (for ${r.who}) ${r.made_from ?? ''}\n${r.content ? `  ${JSON.stringify(r.content, null, 1).replace(/\n/g, '\n  ')}` : ''}`);
    console.log(`${n} questions, ${rows.length} rows.`);
  });
});
await app.close(); await pool.end(); process.exit(0);
