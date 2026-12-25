// What a member wrote and nobody has checked yet. A line is made before the check and goes away when it is done, so a check that failed is made again and nothing is missed.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  // `words` holds the text and who wrote it, always encrypted (platform/sealed-tables.ts).
  `create table if not exists crisis_check (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid, words jsonb, tries integer not null default 0,
     created_at timestamptz not null, next_at timestamptz not null)`,
  // When a person was asked to read it, so that a task they closed does not come back while the AI is away.
  `alter table crisis_check add column if not exists asked_at timestamptz`,
  `create index if not exists crisis_check_next_idx on crisis_check (agency_id, next_at)`,
);
