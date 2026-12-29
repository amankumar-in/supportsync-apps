// What stands in the way on a member, in the to-do list of the overview and nowhere else: coverage first by its own weight, what holds the case back
// (each with the page that solves it), then records that may be the same person.
import type { ObjectDef, RecordRow } from '../../lib/types';
import type { Situation } from '../../ui/Page';
import { useDuplicateSituation } from '../crm/Duplicates';
import { useCoverageSituations } from '../eligibility/MemberCoverage';
import type { ReactNode } from 'react';
import type { IconName } from '../../ui/Icon';
import { agencyToday, formatDate } from '../../lib/format';
import { useCase, useHolds } from './case';
import { useLookAt } from './Head';
import { usePath } from './places';
import { taskHere } from '../../lib/member-places';

/** What stands in the way on the member besides the tasks: coverage, what holds the case back, records that may be the same person. The late ones come first. */
export function useMemberNotices(def: ObjectDef, member: RecordRow): { of: Situation[]; /** The dialogs that these rows open. */ windows: ReactNode } {
  const coverage = useCoverageSituations(member); const duplicates = useDuplicateSituation(def, member);
  // A seat of the care team that is empty is said in the care team, where it is filled.
  // A hold that has a task is that task, which stands in the list of tasks with its day: compared by the task, never by the words.
  const today = useCase(member.id).data?.today ?? agencyToday();
  const holds = useHolds(member).filter((h) => h.kind !== 'Care team' && !h.task_id)
    // A hold whose task is late says so where it stands and comes before the others: the task button counts it as late, and the page must show which one it is.
    .map((h) => ({ ...h, late: Boolean(h.due && h.due < today) })).sort((a, b) => Number(b.late) - Number(a.late))
    .map((h) => ({ tone: h.late ? 'bad' as const : 'warn' as const, title: h.late ? `${h.reason.replace(/\.$/, '')}. Late, due ${formatDate(h.due)}` : h.reason.replace(/\. Claims need it\.$/, '').replace(/\.$/, ''), why: h.owner ?? (/ Claims need it\.$/.test(h.reason) ? 'Claims need it' : undefined), to: h.link ? taskHere(member.id, h.link) : undefined }));
  const look = useLookAt(member); const steps = usePath(member.id);
  // That coverage was never checked is one of the steps of the way, which stand over this.
  const asked = steps.some((s) => s.key === 'covered' && s.state !== 'done');
  const weight = { bad: 0, warn: 1, info: 2 };
  const of = [...coverage.of.filter((x) => !(asked && x && /^Eligibility check due/.test(String(x.title)))), ...holds, ...look, duplicates.situation].filter((x): x is Situation => Boolean(x)).sort((a, b) => weight[a.tone] - weight[b.tone]);
  return { of, windows: <>{coverage.window}{duplicates.window}</> };
}
/** The sign of a row is the sign of the place that it opens, so that it never looks like a box to tick. */
const SIGNS: Array<[RegExp, IconName]> = [[/^\/forms\/|tab=assessments/, 'assessment'], [/care-plan/, 'target'], [/add=contact|contact=1/, 'phone'], [/^\/notes|tab=notes/, 'note'], [/task/, 'tasks'], [/tab=visits|^\/calendar/, 'calendar'], [/tab=(health|medicines|orders)/, 'heart'], [/tab=(coverage|eligibility)/, 'shield'], [/authorization|case-forms|^\/plan-forms/, 'seal'], [/tab=documents/, 'documents']];
export const signOf = (x: Situation): IconName => (x.to ? SIGNS.find(([is]) => is.test(x.to!))?.[1] ?? 'person' : /eligib|coverage|plan/i.test(String(x.title)) ? 'shield' : 'info');
