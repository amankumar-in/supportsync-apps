// Open go-live items across every cell, each with the person who has to close it and by when (CONS-116). An item the
// agency owns, given to one of its administrators, is also a task in the agency, so that it reaches their list and is
// reminded like any other task. Checking the item closes the task.
import { publicBaseUrl } from '../../scheduling/access.js';
import { button, mailIn } from '../../messaging/mail.js';
import { query } from '../../../db/client.js';
import { dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { usDay } from '../../../lib/words.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import type { AgencyRow } from '../../../lib/context.js';
import { closeTask, createTask } from '../../clinical/common.js';
import { systemCtxFor } from '../../workflow/store.js';
import type { Operator } from '../access.js';

import { getCell, listCells, recordChange } from './cells.js';
import { checklist } from './golive.js';

registerDdl(
  `create table if not exists pc_golive_assign (cell_id uuid not null references pc_cell(id) on delete cascade, item_id text not null, owner_id text not null, owner_name text not null, due_on date not null, set_by text not null, set_at timestamptz not null, primary key (cell_id, item_id))`,
  `alter table pc_golive_assign add column if not exists reminded_on date`,
);

const taskKey = (cellId: string, itemId: string) => `golive:${cellId}:${itemId}`;

interface Person { user_id: string; name: string }
const operators = () => query<Person>(`select a.user_id, u.name from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where o.ends_on is null or o.ends_on >= $1 order by u.name`, [dayIn(DEFAULT_ZONE)]);
const administrators = (agencyId: string) => query<Person>(`select m.user_id, u.name from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and r.key = 'agency_admin' and m.status = 'active' order by u.name`, [agencyId]);
const agencyRow = async (id: string) => (await query<AgencyRow>(`select * from agency where id = $1`, [id]))[0];

export async function openItems(scopeAgencyId?: string) {
  const items = await checklist();
  const cells = (await listCells(scopeAgencyId)).filter((c) => c.goLive.status !== 'approved');
  const ids = cells.map((c) => c.id);
  const checked = new Set((await query<{ cell_id: string; item_id: string }>(`select cell_id, item_id from pc_golive_check where cell_id = any($1::uuid[])`, [ids])).map((r) => `${r.cell_id}:${r.item_id}`));
  const given = new Map((await query<{ cell_id: string; item_id: string; owner_id: string; owner_name: string; due_on: string }>(`select cell_id, item_id, owner_id, owner_name, due_on::text from pc_golive_assign where cell_id = any($1::uuid[])`, [ids])).map((r) => [`${r.cell_id}:${r.item_id}`, r]));
  const today = dayIn(DEFAULT_ZONE);
  const rows = cells.flatMap((c) => items.filter((i) => !checked.has(`${c.id}:${i.id}`)).map((i) => {
    const a = given.get(`${c.id}:${i.id}`);
    return { key: `${c.id}:${i.id}`, cellId: c.id, itemId: i.id, item: i.item, owner: i.owner, agencyId: c.agencyId, agencyName: c.agencyName, planName: c.planName, programName: c.programName,
      ownerId: a?.owner_id ?? null, ownerName: a?.owner_name ?? null, dueOn: a?.due_on ?? null, overdue: Boolean(a && a.due_on < today),
      ageDays: Math.max(0, Math.floor((now().getTime() - new Date(c.createdAt).getTime()) / 86_400_000)) };
  }));
  const agencies = [...new Set(cells.map((c) => c.agencyId))];
  return { items: rows, operators: await operators(), administrators: Object.fromEntries(await Promise.all(agencies.map(async (id) => [id, await administrators(id)] as const))) };
}

export async function assignItem(cellId: string, itemId: string, input: { userId: string; dueOn: string }, operator: Operator): Promise<void> {
  const cell = await getCell(cellId);
  const item = (await checklist()).find((i) => i.id === itemId); if (!item) throw notFound('Checklist item');
  const theirs = item.owner === 'supportsync' ? [] : await administrators(cell.agencyId);
  const ours = item.owner === 'agency' ? [] : await operators();
  const person = [...theirs, ...ours].find((p) => p.user_id === input.userId); if (!person) throw badRequest('Choose somebody who can check this item.');
  if (input.dueOn < dayIn(DEFAULT_ZONE)) throw badRequest('The due date is in the past.');
  await query(`insert into pc_golive_assign (cell_id, item_id, owner_id, owner_name, due_on, set_by, set_at) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (cell_id, item_id) do update set owner_id = excluded.owner_id, owner_name = excluded.owner_name, due_on = excluded.due_on, set_by = excluded.set_by, set_at = excluded.set_at`, [cellId, itemId, person.user_id, person.name, input.dueOn, operator.user.name, now()]);
  const agency = await agencyRow(cell.agencyId);
  if (agency) {
    const ctx = await systemCtxFor(agency); await closeTask(ctx, taskKey(cellId, itemId));
    if (theirs.some((p) => p.user_id === person.user_id)) await createTask(ctx, { subject: `Check go-live item ${itemId} for ${cell.planName}`, assignee_id: person.user_id, due_date: input.dueOn, source: 'Compliance', source_key: taskKey(cellId, itemId) });
  }
  const summary = `Go-live item ${itemId} for ${cell.planName}, ${cell.programName} was given to ${person.name}, due ${input.dueOn}.`;
  await recordChange(operator, { action: 'golive.assign', area: 'readiness', agencyId: cell.agencyId, target: cellId, summary, agencySummary: summary });
}

/** Once an item is checked, the agency's task about it is done. */
export async function itemChecked(cellId: string, itemId: string, agencyId: string): Promise<void> {
  const agency = await agencyRow(agencyId); if (agency) await closeTask(await systemCtxFor(agency), taskKey(cellId, itemId));
}

/** An Operator has no tasks in an agency, so an item of theirs is reminded by email: the day before it is due, and every week it stays overdue (CONS-116). */
export async function remindOwners(): Promise<void> {
  const today = dayIn(DEFAULT_ZONE);
  const [company] = await query<{ id: string }>(`select id from agency where settings->'platform'->>'company' = 'true' limit 1`); if (!company) return;
  const due = await query<{ cell_id: string; item_id: string; due_on: string; email: string }>(
    `select a.cell_id, a.item_id, a.due_on::text, u.email from pc_golive_assign a join platform_admin p on p.user_id = a.owner_id join "user" u on u.id = a.owner_id
       where a.due_on <= $1::date + 1 and (a.reminded_on is null or a.reminded_on <= $1::date - 7)
         and not exists (select 1 from pc_golive_check c where c.cell_id = a.cell_id and c.item_id = a.item_id)`, [today]);
  if (!due.length) return;
  const { queueOutbox } = await import('../../scheduling/tables.js');
  for (const d of due) {
    await queueOutbox({ agencyId: company.id, channel: 'email', to: d.email, kind: 'operator_alert', meta: { staff: true }, at: now(), subject: `SupportSync: go-live item ${d.item_id} is due ${usDay(d.due_on)}`, body: mailIn('en', `Go-live item ${d.item_id} is due`, `This item is yours and is due ${usDay(d.due_on)}.`, button('Open the item', `${publicBaseUrl()}/console/readiness?tab=items`)) });
    await query(`update pc_golive_assign set reminded_on = $3 where cell_id = $1 and item_id = $2`, [d.cell_id, d.item_id, today]);
  }
}
