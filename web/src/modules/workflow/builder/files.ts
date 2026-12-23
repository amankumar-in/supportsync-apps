// A workflow as a file: saving one, reading one back, and the copy for another program or plan.
import type { DefinitionRow, WorkflowBody } from '../types';
import { downloadJson } from './model';

export interface ImportFile { name?: string; subjectObject?: string; description?: string | null; body: WorkflowBody }

/** Reads a workflow file saved with "Export". Accepts the whole export or a bare definition body. */
export async function readWorkflowFile(file: File): Promise<ImportFile> {
  let parsed: unknown;
  try { parsed = JSON.parse(await file.text()); } catch { throw new Error('This is not a workflow file. Choose a .json file that was saved with Export.'); }
  const data = parsed as Record<string, unknown>;
  const body = (data.body ?? data) as WorkflowBody;
  if (!body || !Array.isArray(body.steps) || !Array.isArray(body.phases)) throw new Error('This file has no steps or phases.');
  return { name: typeof data.name === 'string' ? data.name : undefined, subjectObject: typeof data.subjectObject === 'string' ? data.subjectObject : undefined, description: typeof data.description === 'string' ? data.description : null, body };
}

/** A copy made for another plan or program: every deadline starts as "not confirmed" until the agency confirms it for that plan. */
export function unconfirmCopy(body: WorkflowBody): WorkflowBody {
  return {
    ...body,
    clocks: body.clocks.map((clock) => ({ ...clock, confirmed: false, confirmationNote: undefined })),
    steps: body.steps.map((step) => ({ ...step, deadline: step.deadline && !step.deadline.clock && step.deadline.amount !== undefined ? { ...step.deadline, confirmed: false } : step.deadline })),
  };
}

export const exportWorkflow = (d: Pick<DefinitionRow, 'key' | 'name' | 'description' | 'subject_object'>, version: number, body: WorkflowBody, draft = false) =>
  downloadJson(`${d.key}-version-${version}${draft ? '-draft' : ''}.json`, { format: 'supportsync.workflow', exportedAt: new Date().toISOString(), name: d.name, description: d.description, subjectObject: d.subject_object, version, body });
