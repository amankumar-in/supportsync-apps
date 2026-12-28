// What stands in the way on a member, in one box under the head and nowhere else: coverage first by its own weight, what holds the case back
// (each with the page that solves it), then records that may be the same person.
import type { ObjectDef, RecordRow } from '../../lib/types';
import { Notice, Panel, type Situation } from '../../ui/Page';
import { Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { useDuplicateSituation } from '../crm/Duplicates';
import { useCoverageSituations } from '../eligibility/MemberCoverage';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from 'antd';
import { agencyToday, formatDate } from '../../lib/format';
import { useCase, useHolds } from './case';
import { useOpenCrisis } from '../crisis/CrisisMark';
import { useLookAt } from './Head';
import { useOnOverview } from './places';
import { taskHere } from '../../lib/member-places';

/** On a wide screen it stands under the head. On a phone the next step comes first and this is a row under it (`inPage`), so that nothing stands between the person and what to do. */
export function MemberNotice(props: { def: ObjectDef; member: RecordRow; inPage?: boolean }) {
  return ['phone', 'upright'].includes(useSize()) === Boolean(props.inPage) ? <InTheWay {...props} /> : null;
}
function InTheWay({ def, member, inPage }: { def: ObjectDef; member: RecordRow; inPage?: boolean }) {
  const coverage = useCoverageSituations(member); const duplicates = useDuplicateSituation(def, member);
  // A seat of the care team that is empty is said in the care team, where it is filled.
  // A hold whose task is already the next step of the page is said there, with its button and its day: compared by the task, never by the words.
  // It stands on the first place only: every other place says beside its name how it stands (./places.ts), and what can harm somebody is in the head everywhere.
  const here = useOnOverview(); const lead = useCase(member.id).data?.lead?.link ?? null;
  const today = useCase(member.id).data?.today ?? agencyToday();
  const holds = useHolds(member).filter((h) => h.kind !== 'Care team' && !(h.task_id && lead === `/tasks?task=${h.task_id}`))
    // A hold whose task is late says so where it stands and comes before the others: the task button counts it as late, and the page must show which one it is.
    .map((h) => ({ ...h, late: Boolean(h.due && h.due < today) })).sort((a, b) => Number(b.late) - Number(a.late))
    .map((h) => ({ tone: h.late ? 'bad' as const : 'warn' as const, title: h.late ? `${h.reason.replace(/\.$/, '')}. Late, due ${formatDate(h.due)}` : h.reason.replace(/\.$/, ''), why: h.owner ?? undefined, action: h.link ? <Link to={taskHere(member.id, h.link)}><Button size="small">Open</Button></Link> : undefined }));
  // What can harm somebody stands in the head, once; how to reach the member safely opens from there.
  const look = useLookAt(member); const danger = Boolean(useOpenCrisis(member.id).data?.crisis);
  if (!here) return <>{coverage.window}{duplicates.window}</>;
  const of = [...coverage.of, ...holds, ...look, duplicates.situation];
  return <>{inPage ? <InRows of={of} others={danger} /> : <Notice of={of} others={danger} line />}{coverage.window}{duplicates.window}</>;
}
/** As rows of a card: one notice with what to do about it, several as one row that opens them. What is late is never folded away, but for a person in danger everything else waits. */
function InRows({ of, others }: { of: Array<Situation | null | false | undefined | ''>; others: boolean }) {
  const [open, setOpen] = useState(false); const all = of.filter((x): x is Situation => Boolean(x)); if (!all.length) return null;
  const late = others ? [] : all.filter((x) => x.tone === 'bad'); const rest = all.filter((x) => !late.includes(x));
  const row = (x: Situation, i: number): RowItem => ({ key: `${x.tone}-${i}`, icon: x.tone === 'info' ? 'info' : 'warning', tone: x.tone === 'info' ? 'info' : x.tone, title: x.title, note: x.why, actions: x.action });
  const folded = !open && rest.length > 1; const words = rest.map((x) => x.title).filter((w): w is string => typeof w === 'string').join(', ');
  return <Panel className="mb-notices"><Rows label="Notices" items={[...late.map(row), ...(folded ? [{ key: 'rest', icon: 'warning' as const, tone: 'warn' as const, title: `${rest.length} ${others ? 'other ' : late.length ? 'more ' : ''}notices`, note: words, onClick: () => setOpen(true), actions: <Icon name="down" size={16} /> }] : rest.map((x, i) => row(x, i + late.length)))]} /></Panel>;
}
