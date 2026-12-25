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

// Until 2026-12-25 the subject of such a task, its link and the lines of a conversation said what it was about. The first line of the details says it, for whoever may read it.
registerDdl(`do $ss$ begin
  if to_regclass('public.o_task') is null or to_regclass('public.msg_message') is null then return; end if;
  update o_task set subject = regexp_replace(subject, ' now: may (be thinking of suicide|have overdosed|be having an emergency|be in danger from someone|hurt someone)$', ' now') where source = 'Safety check' and subject like '% now: may %';
  update o_task set description_rich = to_jsonb('<p><strong>Why:</strong> ' || replace(replace(replace(subject, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</p>' || coalesce(description_rich #>> '{}', '')), description = concat_ws(E'\\n', 'Why: ' || subject, description), subject = 'Follow up now on a safety answer'
   where source = 'Safety check' and source_key like 'form_response:%' and subject <> 'Follow up now on a safety answer' and subject not like '%restricted answer';
  update msg_thread_link set name = 'Safety check' where object = 'task' and name like 'Possible %' and name in ('Possible overdose', 'Possible emergency', 'Possible suicide risk', 'Possible abuse', 'Possible danger to someone else');
  update msg_message set body = regexp_replace(body, '^Possible (overdose|emergency|suicide risk|abuse|danger to someone else)[.] ', 'This person may be in danger. ') where channel = 'event' and body like 'Possible %. %Urgent tasks went to %';
  update msg_message set body = regexp_replace(regexp_replace(body, ' closed this as a false alarm: .*$', ' closed this as a false alarm. The reason is in the task.'), ' wrote down what was done: .*$', ' closed this and wrote down what was done. It is in the task.') where channel = 'event' and (body like '% closed this as a false alarm: %' or body like '% wrote down what was done: %');
end $ss$`);
