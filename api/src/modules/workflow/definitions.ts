// Workflow definitions as versioned data: the template library, installing a template for an agency,
// drafts and published versions, and moving running instances onto a newer version on request.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getObject } from '../../platform/registry.js';
import { forgetAgencyWorkflows, idle, loadVersion, startInstance, withInstance, type Actor, type DefinitionRow } from './runtime.js';
import { getTemplate } from './templates/index.js';
import { templateProblems } from './messages.js';
import { messageProblems, validateBody, workflowBodySchema, type StepDef, type WorkflowBody } from './types.js';

export interface VersionRow { id: string; definition_id: string; version: number; status: 'draft' | 'published' | 'retired'; body: WorkflowBody; notes: string | null; created_at: Date; created_by: string | null; updated_at: Date; published_at: Date | null; published_by: string | null }

export async function getDefinition(agencyId: string, id: string): Promise<DefinitionRow> {
  const [row] = await query<DefinitionRow>(`select * from wf_definition where agency_id = $1 and id = $2`, [agencyId, id]);
  if (!row) throw notFound('Workflow');
  return row;
}

export async function listDefinitions(agencyId: string) {
  return query(
    `select d.id, d.key, d.name, d.description, d.subject_object, d.program_id, d.payer_id, d.template_key, d.template_version, d.status, d.auto_start, d.published_version, d.updated_at,
            (select max(v.version) from wf_definition_version v where v.definition_id = d.id and v.status = 'draft') as draft_version,
            (select count(*)::int from wf_instance i where i.definition_id = d.id and i.status = 'active') as running,
            (select count(*)::int from wf_instance i where i.definition_id = d.id and i.status = 'active' and i.version < d.published_version) as running_on_older_version,
            (select name from o_program p where p.id = d.program_id) as program_name, (select name from o_payer p where p.id = d.payer_id) as payer_name
       from wf_definition d where d.agency_id = $1 order by d.name`,
    [agencyId],
  );
}

export async function listVersions(definitionId: string) {
  return query(
    `select v.id, v.version, v.status, v.notes, v.created_at, v.created_by, v.updated_at, v.published_at, v.published_by, jsonb_array_length(v.body->'steps') as steps, jsonb_array_length(v.body->'phases') as phases,
            (select count(*)::int from wf_instance i where i.version_id = v.id and i.status = 'active') as running
       from wf_definition_version v where v.definition_id = $1 order by v.version desc`,
    [definitionId],
  );
}

export async function getVersion(definitionId: string, version: number | 'draft' | 'published'): Promise<VersionRow> {
  const where = version === 'draft' ? `status = 'draft'` : version === 'published' ? `status = 'published'` : `version = $2`;
  const [row] = await query<VersionRow>(`select * from wf_definition_version where definition_id = $1 and ${where} order by version desc limit 1`, version === 'draft' || version === 'published' ? [definitionId] : [definitionId, version]);
  if (!row) throw notFound(version === 'draft' ? 'Draft' : 'Version');
  return row;
}

const keyOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'workflow';

async function uniqueKey(agencyId: string, wanted: string): Promise<string> {
  const taken = new Set((await query<{ key: string }>(`select key from wf_definition where agency_id = $1`, [agencyId])).map((r) => r.key));
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; n < 500; n++) if (!taken.has(`${wanted}_${n}`)) return `${wanted}_${n}`;
  throw conflict('Choose a different name for this workflow.');
}

const blankBody = (subject: string): WorkflowBody => ({
  lanes: [{ key: 'agency', name: 'Agency staff', type: 'agency' }, { key: 'system', name: 'SupportSync', type: 'system' }],
  responsibilities: [{ key: 'owner', label: 'Record owner', resolve: [{ type: 'field', path: 'subject.owner_id' }] }],
  phases: [{ key: 'start', n: 1, title: 'Getting started', mode: 'once', entry: ['first_step'] }],
  steps: [{ key: 'first_step', phase: 'start', title: 'First step', description: '', kind: 'action', lane: 'agency', role: 'owner', completion: { mode: 'manual', allowManual: true }, source: { labels: ['AGENCY'], confirmed: true, citations: [], sources: [] }, next: [] }],
  clocks: [], anchors: {}, context: [], start: [{ step: 'first_step' }], notes: [`Runs on ${getObject(subject)?.plural.toLowerCase() ?? subject}.`],
});

export async function createDefinition(agencyId: string, actor: Actor, input: { name: string; description?: string | null; subjectObject: string; programId?: string | null; payerId?: string | null; templateKey?: string | null; autoStart?: boolean; publish?: boolean }): Promise<{ definition: DefinitionRow; version: number; published: boolean; existing: boolean }> {
  const template = input.templateKey ? getTemplate(input.templateKey) : null;
  if (input.templateKey && !template) throw notFound('Template');
  const subject = template?.subject ?? input.subjectObject;
  if (!getObject(subject)) throw badRequest('Choose the record type this workflow runs on.');
  if (template) {
    const [existing] = await query<DefinitionRow>(`select * from wf_definition where agency_id = $1 and template_key = $2 and program_id is not distinct from $3 and payer_id is not distinct from $4`, [agencyId, template.key, input.programId ?? null, input.payerId ?? null]);
    if (existing) return { definition: existing, version: existing.published_version ?? 1, published: Boolean(existing.published_version), existing: true };
  }
  const body = template ? template.body : blankBody(subject);
  const key = await uniqueKey(agencyId, template?.key ?? keyOf(input.name));
  const at = now();
  const [definition] = await query<DefinitionRow>(
    `insert into wf_definition (agency_id, key, name, description, subject_object, program_id, payer_id, template_key, template_version, auto_start, created_at, created_by, updated_at, updated_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$11,$12) returning *`,
    [agencyId, key, input.name, input.description ?? template?.description ?? null, subject, input.programId ?? null, input.payerId ?? null, template?.key ?? null, template?.version ?? null, input.autoStart ?? true, at, actor.id],
  );
  await query(`insert into wf_definition_version (agency_id, definition_id, version, status, body, notes, created_at, created_by, updated_at, updated_by) values ($1,$2,1,'draft',$3,$4,$5,$6,$5,$6)`, [agencyId, definition!.id, JSON.stringify(body), template ? `Installed from the template “${template.name}” (${template.version}).` : 'First draft.', at, actor.id]);
  let published = false;
  if (input.publish) { await publishDraft(agencyId, definition!.id, actor); published = true; }
  forgetAgencyWorkflows(agencyId);
  await audit({ agencyId, userId: actor.id, userName: actor.name, action: 'setup', object: 'workflow', recordId: definition!.id, recordLabel: input.name, summary: template ? `Installed the workflow template ${template.name}` : `Created the workflow ${input.name}` });
  return { definition: await getDefinition(agencyId, definition!.id), version: 1, published, existing: false };
}

export async function updateDefinition(agencyId: string, id: string, actor: Actor, patch: { name?: string; description?: string | null; programId?: string | null; payerId?: string | null; autoStart?: boolean; status?: 'active' | 'archived' }): Promise<DefinitionRow> {
  const current = await getDefinition(agencyId, id);
  await query(
    `update wf_definition set name = $3, description = $4, program_id = $5, payer_id = $6, auto_start = $7, status = $8, updated_at = $9, updated_by = $10 where agency_id = $1 and id = $2`,
    [agencyId, id, patch.name ?? current.name, patch.description === undefined ? current.description : patch.description, patch.programId === undefined ? current.program_id : patch.programId, patch.payerId === undefined ? current.payer_id : patch.payerId,
      patch.autoStart ?? current.auto_start, patch.status ?? current.status, now(), actor.id],
  );
  forgetAgencyWorkflows(agencyId);
  await audit({ agencyId, userId: actor.id, userName: actor.name, action: 'setup', object: 'workflow', recordId: id, recordLabel: current.name, summary: `Changed the workflow ${current.name}: ${Object.keys(patch).join(', ')}` });
  return getDefinition(agencyId, id);
}

/** The draft being edited; created from the published version when there is none. */
export async function ensureDraft(agencyId: string, definitionId: string, actor: Actor): Promise<VersionRow> {
  await getDefinition(agencyId, definitionId);
  const [draft] = await query<VersionRow>(`select * from wf_definition_version where definition_id = $1 and status = 'draft' order by version desc limit 1`, [definitionId]);
  if (draft) return draft;
  const [latest] = await query<VersionRow>(`select * from wf_definition_version where definition_id = $1 order by version desc limit 1`, [definitionId]);
  if (!latest) throw notFound('Version');
  const [created] = await query<VersionRow>(
    `insert into wf_definition_version (agency_id, definition_id, version, status, body, notes, created_at, created_by, updated_at, updated_by) values ($1,$2,$3,'draft',$4,$5,$6,$7,$6,$7) returning *`,
    [agencyId, definitionId, latest.version + 1, JSON.stringify(latest.body), `Draft started from version ${latest.version}.`, now(), actor.id],
  );
  return created!;
}

export function checkBody(raw: unknown): { body: WorkflowBody; problems: string[] } {
  const body = workflowBodySchema.parse(raw) as WorkflowBody;
  return { body, problems: [...validateBody(body), ...body.steps.flatMap((s) => messageProblems([...(s.onEnter ?? []), ...(s.onComplete ?? [])]).map((p) => `${s.title}: ${p}`))] };
}

export async function saveDraft(agencyId: string, definitionId: string, actor: Actor, raw: unknown, notes?: string | null): Promise<{ version: number; problems: string[] }> {
  const draft = await ensureDraft(agencyId, definitionId, actor);
  const { body, problems } = checkBody(raw);
  await query(`update wf_definition_version set body = $2, notes = coalesce($3, notes), updated_at = $4, updated_by = $5 where id = $1`, [draft.id, JSON.stringify(body), notes ?? null, now(), actor.id]);
  return { version: draft.version, problems };
}

/** Changes one part of the draft (a step, a clock, a responsibility, a phase) without sending the whole definition. */
export async function patchDraft(agencyId: string, definitionId: string, actor: Actor, change: (body: WorkflowBody) => void): Promise<{ version: number; problems: string[]; body: WorkflowBody }> {
  const draft = await ensureDraft(agencyId, definitionId, actor);
  const body = structuredClone(draft.body);
  change(body);
  const checked = checkBody(body);
  await query(`update wf_definition_version set body = $2, updated_at = $3, updated_by = $4 where id = $1`, [draft.id, JSON.stringify(checked.body), now(), actor.id]);
  return { version: draft.version, problems: checked.problems, body: checked.body };
}

export async function discardDraft(agencyId: string, definitionId: string): Promise<void> {
  const definition = await getDefinition(agencyId, definitionId);
  if (!definition.published_version) throw badRequest('This workflow has only a draft. Archive the workflow instead.');
  await query(`delete from wf_definition_version where definition_id = $1 and status = 'draft'`, [definitionId]);
}

export async function publishDraft(agencyId: string, definitionId: string, actor: Actor, notes?: string | null): Promise<{ version: number; runningOnOlder: number }> {
  const definition = await getDefinition(agencyId, definitionId);
  const [draft] = await query<VersionRow>(`select * from wf_definition_version where definition_id = $1 and status = 'draft' order by version desc limit 1`, [definitionId]);
  if (!draft) throw badRequest('There is no draft to publish.');
  const { problems } = checkBody(draft.body); problems.push(...await templateProblems(agencyId, definition.subject_object, draft.body.steps.flatMap((s) => [...(s.onEnter ?? []), ...(s.onComplete ?? [])])));
  if (problems.length) throw badRequest(`Fix these before publishing: ${problems.slice(0, 8).join(' ')}`);
  const at = now();
  await query(`update wf_definition_version set status = 'retired', updated_at = $2 where definition_id = $1 and status = 'published'`, [definitionId, at]);
  await query(`update wf_definition_version set status = 'published', published_at = $2, published_by = $3, notes = coalesce($4, notes), updated_at = $2 where id = $1`, [draft.id, at, actor.id, notes ?? null]);
  await query(`update wf_definition set published_version = $2, updated_at = $3, updated_by = $4 where id = $1`, [definitionId, draft.version, at, actor.id]);
  forgetAgencyWorkflows(agencyId);
  await audit({ agencyId, userId: actor.id, userName: actor.name, action: 'setup', object: 'workflow', recordId: definitionId, recordLabel: definition.name, summary: `Published version ${draft.version} of the workflow ${definition.name}` });
  const [older] = await query<{ count: number }>(`select count(*)::int as count from wf_instance where definition_id = $1 and status = 'active' and version < $2`, [definitionId, draft.version]);
  // Running instances stay on the version they started on until someone applies the new one to them.
  return { version: draft.version, runningOnOlder: older?.count ?? 0 };
}

const comparable = (step: StepDef) => JSON.stringify({ ...step, layout: undefined, guidance: undefined });

export function diffBodies(from: WorkflowBody, to: WorkflowBody) {
  const before = new Map(from.steps.map((s) => [s.key, s]));
  const after = new Map(to.steps.map((s) => [s.key, s]));
  const clocksBefore = new Map(from.clocks.map((c) => [c.key, JSON.stringify(c)]));
  return {
    addedSteps: to.steps.filter((s) => !before.has(s.key)).map((s) => ({ key: s.key, title: s.title })),
    removedSteps: from.steps.filter((s) => !after.has(s.key)).map((s) => ({ key: s.key, title: s.title })),
    changedSteps: to.steps.filter((s) => before.has(s.key) && comparable(before.get(s.key)!) !== comparable(s)).map((s) => ({ key: s.key, title: s.title })),
    changedClocks: to.clocks.filter((c) => clocksBefore.get(c.key) !== JSON.stringify(c)).map((c) => ({ key: c.key, name: c.name })),
    removedClocks: from.clocks.filter((c) => !to.clocks.some((x) => x.key === c.key)).map((c) => ({ key: c.key, name: c.name })),
  };
}

/** Applies a published version to instances still running on an older one. Nothing moves unless this is called. */
export async function applyVersion(agencyId: string, definitionId: string, actor: Actor, input: { toVersion?: number; instanceIds?: string[]; dryRun?: boolean }) {
  const definition = await getDefinition(agencyId, definitionId);
  const target = await getVersion(definitionId, input.toVersion ?? 'published');
  if (target.status === 'draft') throw badRequest('Publish the draft before applying it to running workflows.');
  const loaded = await loadVersion(target.id);
  const instances = await query<{ id: string; version: number; subject_id: string }>(
    `select id, version, subject_id from wf_instance where agency_id = $1 and definition_id = $2 and status = 'active' and version <> $3 ${input.instanceIds?.length ? 'and id = any($4::uuid[])' : ''} order by started_at`,
    input.instanceIds?.length ? [agencyId, definitionId, target.version, input.instanceIds] : [agencyId, definitionId, target.version],
  );
  const results = [];
  for (const instance of instances) {
    let before = new Map<string, StepDef>();
    const outcome = await withInstance(instance.id, actor, async (run) => {
      before = run.def.steps;
      const changes = await run.migrate(loaded, actor, Boolean(input.dryRun));
      return changes;
    });
    if (!input.dryRun) await withInstance(instance.id, actor, async (run) => { await run.reopenUnproven(before); await run.reevaluate(null); });
    results.push({ instanceId: instance.id, subjectId: instance.subject_id, fromVersion: instance.version, toVersion: target.version, openStepsClosed: outcome.removedOpen, stepsAdded: outcome.added.length, stepsRenamed: outcome.retitled.length });
  }
  await idle();
  if (!input.dryRun && results.length) await audit({ agencyId, userId: actor.id, userName: actor.name, action: 'setup', object: 'workflow', recordId: definitionId, recordLabel: definition.name, summary: `Applied version ${target.version} of ${definition.name} to ${results.length} running workflow${results.length === 1 ? '' : 's'}` });
  return { toVersion: target.version, dryRun: Boolean(input.dryRun), instances: results };
}

/**
 * Brings an installed template up to the template's current version, when the agency has not changed it: every
 * version so far came straight from the template. The new version is published and applied to running workflows.
 * An edited workflow is left alone (its owner can compare and copy changes by hand).
 */
export async function upgradeFromTemplate(agencyId: string, definitionId: string, actor: Actor): Promise<{ upgraded: boolean; reason?: 'current' | 'not_template' | 'edited' | 'draft'; version?: number; applied?: number }> {
  const definition = await getDefinition(agencyId, definitionId);
  const template = definition.template_key ? getTemplate(definition.template_key) : null;
  if (!template) return { upgraded: false, reason: 'not_template' };
  if (definition.template_version === template.version) return { upgraded: false, reason: 'current' };
  // A draft opened and never changed (same body as the published version) is not an edit.
  await query(`delete from wf_definition_version d using wf_definition_version p where d.definition_id = $1 and d.status = 'draft' and p.definition_id = $1 and p.status = 'published' and d.body = p.body`, [definitionId]);
  const versions = await query<{ status: string; notes: string | null }>(`select status, notes from wf_definition_version where definition_id = $1`, [definitionId]);
  if (versions.some((v) => v.status === 'draft')) return { upgraded: false, reason: 'draft' };
  if (versions.some((v) => !/^(Installed from|Updated to) the template/.test(v.notes ?? ''))) return { upgraded: false, reason: 'edited' };
  const note = `Updated to the template “${template.name}” (${template.version}).`;
  await saveDraft(agencyId, definitionId, actor, template.body, note);
  await query(`update wf_definition_version set notes = $2 where definition_id = $1 and status = 'draft'`, [definitionId, note]);
  const { version } = await publishDraft(agencyId, definitionId, actor, note);
  await query(`update wf_definition set template_version = $2, updated_at = $3 where id = $1`, [definitionId, template.version, now()]);
  const applied = await applyVersion(agencyId, definitionId, actor, { toVersion: version });
  return { upgraded: true, version, applied: applied.instances.length };
}

/** Starts the workflow for records that match it and have none running. */
export async function startForExisting(agencyId: string, definitionId: string, actor: Actor, limit = 2000): Promise<{ started: number; skipped: Array<{ id: string; reason: string }> }> {
  const definition = await getDefinition(agencyId, definitionId);
  const object = getObject(definition.subject_object);
  if (!object) throw badRequest('The record type for this workflow no longer exists.');
  const has = (field: string) => object.fields.some((f) => f.key === field);
  const where = [`t.agency_id = $1`, `t.deleted_at is null`, `not exists (select 1 from wf_instance i where i.definition_id = $2 and i.subject_id = t.id)`];
  const params: unknown[] = [agencyId, definitionId];
  if (definition.program_id && has('program_id')) { params.push(definition.program_id); where.push(`t.program_id = $${params.length}`); }
  if (definition.payer_id && has('payer_id')) { params.push(definition.payer_id); where.push(`t.payer_id = $${params.length}`); }
  const rows = await query<{ id: string }>(`select t.id from o_${object.key} t where ${where.join(' and ')} order by t.created_at limit ${Math.min(limit, 5000)}`, params);
  let started = 0;
  const skipped: Array<{ id: string; reason: string }> = [];
  for (const row of rows) {
    const result = await startInstance(definition, row.id, actor, { note: 'Started for a record that already existed.' });
    if (result.started) started += 1; else skipped.push({ id: row.id, reason: result.reason ?? 'Not started.' });
  }
  await idle();
  return { started, skipped };
}
