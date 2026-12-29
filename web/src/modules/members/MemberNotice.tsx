// What stands in the way on a member, in one card of the overview and nowhere else: coverage first by its own weight, what holds the case back
// (each with the page that solves it), then records that may be the same person.
import type { ObjectDef, RecordRow } from '../../lib/types';
import { Panel, type Situation } from '../../ui/Page';
import { Rows, type RowItem } from '../../ui/Cards';
import { useDuplicateSituation } from '../crm/Duplicates';
import { useCoverageSituations } from '../eligibility/MemberCoverage';
import { useState } from 'react';
import { Button } from 'antd';
import type { IconName } from '../../ui/Icon';
import { agencyToday, formatDate } from '../../lib/format';
import { useCase, useHolds } from './case';
import { useLookAt } from './Head';
import { useOnOverview, usePath } from './places';
import { taskHere } from '../../lib/member-places';

/** A row of a card under the next step: the step comes first, so that nothing stands between the person and what to do. A person in danger is above everything (modules/crisis/CrisisMark.tsx). */
export function MemberNotice({ def, member }: { def: ObjectDef; member: RecordRow }) {
  const coverage = useCoverageSituations(member); const duplicates = useDuplicateSituation(def, member);
  // A seat of the care team that is empty is said in the care team, where it is filled.
  // A hold whose task is already the next step of the page is said there, with its button and its day: compared by the task, never by the words.
  // It stands on the first place only: every other place says beside its name how it stands (./places.ts), and what can harm somebody is in the head everywhere.
  const here = useOnOverview(); const lead = useCase(member.id).data?.lead?.link ?? null;
  const today = useCase(member.id).data?.today ?? agencyToday();
  const holds = useHolds(member).filter((h) => h.kind !== 'Care team' && !(h.task_id && lead === `/tasks?task=${h.task_id}`))
    // A hold whose task is late says so where it stands and comes before the others: the task button counts it as late, and the page must show which one it is.
    .map((h) => ({ ...h, late: Boolean(h.due && h.due < today) })).sort((a, b) => Number(b.late) - Number(a.late))
    .map((h) => ({ tone: h.late ? 'bad' as const : 'warn' as const, title: h.late ? `${h.reason.replace(/\.$/, '')}. Late, due ${formatDate(h.due)}` : h.reason.replace(/\. Claims need it\.$/, '').replace(/\.$/, ''), why: h.owner ?? (/ Claims need it\.$/.test(h.reason) ? 'Claims need it' : undefined), to: h.link ? taskHere(member.id, h.link) : undefined }));
  const look = useLookAt(member); const steps = usePath(member.id);
  if (!here) return <>{coverage.window}{duplicates.window}</>;
  // That coverage was never checked is one of the steps of the way, which stand over this.
  const asked = steps.some((s) => s.key === 'covered' && s.state !== 'done');
  return <><InRows of={[...coverage.of.filter((x) => !(asked && x && /^Eligibility check due/.test(String(x.title)))), ...holds, ...look, duplicates.situation]} />{coverage.window}{duplicates.window}</>;
}
const FEW = 3;
/** The sign of a row is the sign of the place that it opens, so that it never looks like a box to tick. */
const SIGNS: Array<[RegExp, IconName]> = [[/^\/forms\/|tab=assessments/, 'assessment'], [/care-plan/, 'target'], [/^\/notes|tab=notes/, 'note'], [/tab=calls/, 'phone'], [/task/, 'tasks'], [/tab=visits|^\/calendar/, 'calendar'], [/tab=(health|medicines|orders)/, 'heart'], [/tab=(coverage|eligibility)/, 'shield'], [/authorization|case-forms|^\/plan-forms/, 'seal'], [/tab=documents/, 'documents']];
const signOf = (x: Situation): IconName => (x.to ? SIGNS.find(([is]) => is.test(x.to!))?.[1] ?? 'person' : /eligib|coverage|plan/i.test(String(x.title)) ? 'shield' : 'info');
/** What else waits, in rows: the late ones first, three in view and the others one press away. */
function InRows({ of }: { of: Array<Situation | null | false | undefined | ''> }) {
  const [open, setOpen] = useState(false); const weight = { bad: 0, warn: 1, info: 2 }; const all = of.filter((x): x is Situation => Boolean(x)).sort((a, b) => weight[a.tone] - weight[b.tone]); if (!all.length) return null;
  const late = all.filter((x) => x.tone === 'bad').length; const shown = open ? all : all.slice(0, Math.max(FEW, late));
  return (
    <Panel title="Also to do" className="mb-notices" extra={all.length > Math.max(FEW, late) && <Button type="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : `See all ${all.length}`}</Button>}>
      <Rows lined label="Also to do" items={shown.map((x, i): RowItem => ({ key: `${x.tone}-${i}`, icon: signOf(x), title: x.title, note: x.why, late: x.tone === 'bad', to: x.to, actions: x.to ? undefined : x.action }))} />
    </Panel>
  );
}
