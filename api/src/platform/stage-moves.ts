// Every move of a record from one stage to another, kept by the database itself: whichever way the stage changed (a person, an automation, the product's own SQL),
// the time in each stage is right. A line holds stages and times only, never a word about the record.
import { query } from '../db/client.js';
import { registerTables, tableOf } from './ddl.js';
import { allObjects } from './registry.js';

registerTables(async function stageMoves() {
  const isNew = !(await query<{ t: string | null }>(`select to_regclass('public.stage_move')::text as t`))[0]!.t;
  await query(`create table if not exists stage_move (id bigint generated always as identity primary key, agency_id uuid not null references agency(id) on delete cascade, object text not null, record_id uuid not null, from_stage text, to_stage text, at timestamptz not null, moved_by text)`);
  await query(`create index if not exists stage_move_record_idx on stage_move (agency_id, object, record_id, at)`);
  // The stage and who changed it are read from the row, by the names the trigger was made with.
  await query(`create or replace function stage_moved() returns trigger language plpgsql as $f$
    declare was jsonb := to_jsonb(old); is_now jsonb := to_jsonb(new);
    begin
      insert into stage_move (agency_id, object, record_id, from_stage, to_stage, at, moved_by)
        values (new.agency_id, tg_argv[0], new.id, was->>tg_argv[1], is_now->>tg_argv[1], case when new.updated_at is distinct from old.updated_at then new.updated_at else clock_timestamp() end, case when new.updated_at is distinct from old.updated_at then new.updated_by end);
      return null;
    end $f$`);
  for (const def of allObjects()) if (def.stageField && !def.fields.find((f) => f.key === def.stageField)?.sql) {
    const table = tableOf(def);
    await query(`create or replace trigger stage_moves after update of "${def.stageField}" on ${table} for each row when (old."${def.stageField}" is distinct from new."${def.stageField}") execute function stage_moved('${def.key}', '${def.stageField}')`);
  }
  // What was moved before this table existed stands in the timelines.
  if (isNew) await query(`insert into stage_move (agency_id, object, record_id, from_stage, to_stage, at, moved_by)
    select agency_id, object, record_id, meta->>'from', meta->>'to', occurred_at, user_id from activity where type = 'stage_change' and deleted_at is null and agency_id is not null and (meta->>'to') is not null order by occurred_at, created_at`);
});

export interface StageMoveRow { from: string | null; to: string | null; at: Date; by: string | null }
export const movesOf = (agencyId: string, object: string, id: string) => query<StageMoveRow>(
  `select s.from_stage as from, s.to_stage as to, s.at, u.name as by from stage_move s left join "user" u on u.id = s.moved_by where s.agency_id = $1 and s.object = $2 and s.record_id = $3 order by s.at, s.id`, [agencyId, object, id]);
