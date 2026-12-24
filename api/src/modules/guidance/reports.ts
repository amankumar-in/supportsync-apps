// "Wrong" and "Report a gap" on an answer about a rule (TELE-178, TELE-233). The report that reaches SupportSync holds what
// an Operator needs to look at the library: which documents were cited, and the reporter's own note. The question and the
// answer can speak of a member, so neither is copied: they stay in the agency's conversation.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { conversationOf } from '../assistant/store.js';
import { looksPersonal } from './library.js';

registerDdl(`create table if not exists guidance_report (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, conversation_id uuid not null, user_id text not null, user_name text not null, kind text not null, note text not null default '', cited jsonb not null default '[]', status text not null default 'open', reply text, created_at timestamptz not null, answered_by text, answered_at timestamptz)`);

export type Kind = 'wrong' | 'gap';
interface Cited { source_id: string; page: number | null }
export interface Report { id: string; kind: Kind; note: string; status: 'open' | 'answered'; reply: string | null; created_at: Date; answered_at: Date | null; cited: Cited[] }

export const citedIn = (answer: string): Cited[] => {
  const found = [...answer.matchAll(/\]\(\/documents\/guidance\/([0-9a-f-]{36})(?:\?page=(\d+))?\)/g)].map((m) => ({ source_id: m[1]!, page: m[2] ? Number(m[2]) : null }));
  return [...new Map(found.map((c) => [`${c.source_id}:${c.page}`, c])).values()].slice(0, 8);
};

export async function fileReport(ctx: Ctx, input: { conversationId: string; kind: Kind; answer: string; note: string }): Promise<Report> {
  await conversationOf(ctx, input.conversationId);
  const what = looksPersonal(input.note); if (what) throw badRequest(`Your note seems to hold ${what}. SupportSync reads this note, so leave it out.`);
  const [row] = await query<Report>(`insert into guidance_report (agency_id, conversation_id, user_id, user_name, kind, note, cited, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, kind, note, status, reply, created_at, answered_at, cited`,
    [ctx.agency.id, input.conversationId, ctx.user.id, ctx.user.name, input.kind, input.note, JSON.stringify(citedIn(input.answer)), now()]);
  return row!;
}

/** The reporter's own reports of one conversation, with what came back. */
export const myReports = (ctx: Ctx, conversationId: string): Promise<Report[]> => query<Report>(`select id, kind, note, status, reply, created_at, answered_at, cited from guidance_report where agency_id = $1 and user_id = $2 and conversation_id = $3 order by created_at`, [ctx.agency.id, ctx.user.id, conversationId]);

/** For the console: no name of the reporter and nothing from the conversation. */
export async function consoleReports(): Promise<Array<{ id: string; kind: Kind; note: string; status: string; reply: string | null; created_at: Date; agency: string; documents: string[] }>> {
  const rows = await query<{ id: string; kind: Kind; note: string; status: string; reply: string | null; created_at: Date; agency: string; cited: Cited[] }>(`select r.id, r.kind, r.note, r.status, r.reply, r.created_at, a.name as agency, r.cited from guidance_report r join agency a on a.id = r.agency_id order by (r.status = 'open') desc, r.created_at desc limit 500`);
  const ids = [...new Set(rows.flatMap((r) => r.cited.map((c) => c.source_id)))];
  const titles = new Map((await query<{ id: string; name: string }>(`select id, title || ', ' || edition as name from guidance_source where id = any($1::uuid[])`, [ids])).map((s) => [s.id, s.name]));
  return rows.map(({ cited, ...r }) => ({ ...r, documents: cited.map((c) => `${titles.get(c.source_id) ?? 'A document no longer in the library'}${c.page ? `, p. ${c.page}` : ''}`) }));
}

export async function answerReport(id: string, reply: string, by: string): Promise<void> {
  const rows = await query(`update guidance_report set status = 'answered', reply = $2, answered_by = $3, answered_at = $4 where id = $1 returning id`, [id, reply, by, now()]); if (!rows.length) throw notFound('Report');
}
