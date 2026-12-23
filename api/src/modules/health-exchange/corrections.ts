// Corrections of the records in a summary or an answer to an app, which must go along with them (45 CFR 164.526(c) and (d)(5)).
import type { Ctx } from '../../lib/context.js';
import { amendmentsOf } from '../compliance/amendment-text.js';
import type { Entry, Kind } from './model.js';

/** The record type an entry was collected from. */
const OBJECT_OF: Partial<Record<Kind, string>> = { problem: 'diagnosis', medication: 'medication', allergy: 'allergy', result: 'lab_result', vital: 'vital_sign', immunization: 'immunization', goal: 'care_plan_goal', visit: 'note', stay: 'transition_event', procedure: 'health_history', family: 'health_history', social: 'health_history' };
export async function correctionsFor(ctx: Pick<Ctx, 'agency'>, memberId: string, entries: Entry[]): Promise<string | undefined> {
  const found = await amendmentsOf(ctx, memberId, entries.filter((e) => e.id && OBJECT_OF[e.kind]).map((e) => ({ object: OBJECT_OF[e.kind]!, id: String(e.id) })));
  return found.length ? found.map((c) => c.text).join('\n\n') : undefined;
}
