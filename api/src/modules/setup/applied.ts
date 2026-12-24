// Which version of the setup a record was made under, and which one shows it now (CUST-201): page layout, names, fields and lists from the setup history, the
// workflow with the version it started on, and the rules that ran on it with theirs. A record is never rewritten when setup changes, so this says why it looks as it does.
// Precedent: Salesforce keeps the flow version of every interview; Epic shows the build version behind a filed form.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { defineAction } from '../../platform/actions.js';
import { agencyPicklists, getRecord, objectFor } from '../../platform/engine.js';

interface Line { kind: string; item: string; label: string; first: number; first_at: Date | null; now: number; now_at: Date | null }

defineAction({
  name: 'show_applied_setup', title: 'View setup versions of a record', effect: 'read', permission: [], description: 'Which versions of the page layout, fields, lists, workflow and automation rules applied to one record: when it was created and now.',
  input: z.object({ object: z.string().max(60).describe('Record type, such as member or referral.'), id: z.uuid().describe('The record.') }),
  run: async (ctx, i) => {
    const object = await objectFor(ctx, i.object); const record = await getRecord(ctx, object.key, i.id); const created = record.created_at as unknown as Date; const shown = new Map(object.fields.map((f) => [f.key, f]));
    const lists = new Map((await agencyPicklists(ctx.agency.id)).filter((l) => object.fields.some((f) => f.picklist === l.key)).map((l) => [l.key, l.label]));
    const rows = await query<Omit<Line, 'label'> & { label: string }>(
      `select kind, item, (array_agg(label order by number desc))[1] as label, coalesce(max(number) filter (where at <= $4), 0)::int as first, max(at) filter (where at <= $4) as first_at, max(number)::int as now, max(at) as now_at
         from setup_change where agency_id = $1 and ((kind in ('record_type', 'record_layout') and item = $2) or (kind = 'field' and split_part(item, '.', 1) = $2) or (kind = 'picklist' and item = any($3))) group by kind, item`,
      [ctx.agency.id, object.key, [...lists.keys()], created]);
    // A field the person's role does not show stays unnamed.
    const settings: Line[] = rows.filter((r) => r.kind !== 'field' || shown.has(r.item.slice(object.key.length + 1))).map((r) => ({ ...r, label: r.kind === 'record_layout' ? 'Page layout' : r.kind === 'record_type' ? 'Names and list columns' : r.kind === 'picklist' ? `List: ${lists.get(r.item)}` : `Field: ${shown.get(r.item.slice(object.key.length + 1))!.label}` }));
    const order = ['record_layout', 'record_type', 'picklist', 'field']; settings.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.label.localeCompare(b.label));
    const workflows = await query<{ name: string; version: number; started_at: Date; now: number | null; status: string }>(
      `select d.name, w.version, w.started_at, d.published_version as now, w.status from wf_instance w join wf_definition d on d.id = w.definition_id where w.agency_id = $1 and w.subject_object = $2 and w.subject_id = $3 order by w.started_at desc limit 20`, [ctx.agency.id, object.key, i.id]);
    const rules = await query<{ name: string; version: number; at: Date; now: number }>(
      `select r.name, a.rule_version as version, max(a.started_at) as at, r.version as now from auto_run a join auto_rule r on r.id = a.rule_id where a.agency_id = $1 and a.object = $2 and a.record_id = $3 and not a.dry_run and a.status in ('success', 'failed', 'running', 'waiting', 'paused')
        group by r.id, r.name, a.rule_version, r.version order by max(a.started_at) desc limit 30`, [ctx.agency.id, object.key, i.id]);
    return { created_at: created, settings, workflows, rules };
  },
});
