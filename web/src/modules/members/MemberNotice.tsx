// What stands in the way on a member, in one box under the head and nowhere else: coverage first by its own weight, what holds the case back
// (each with the page that solves it), then records that may be the same person.
import type { ObjectDef, RecordRow } from '../../lib/types';
import { Notice } from '../../ui/Page';
import { useDuplicateSituation } from '../crm/Duplicates';
import { useCoverageSituations } from '../eligibility/MemberCoverage';
import { Link, useSearchParams } from 'react-router';
import { Button } from 'antd';
import { agencyToday, formatDate } from '../../lib/format';
import { useCase, useHolds } from './case';
import { useOpenCrisis } from '../crisis/CrisisMark';
import { useLookAt } from './Head';

export function MemberNotice({ def, member }: { def: ObjectDef; member: RecordRow }) {
  const coverage = useCoverageSituations(member); const duplicates = useDuplicateSituation(def, member);
  // A seat of the care team that is empty is said in the care team, where it is filled.
  // A hold whose task is already the next step of the page is said there, with its button and its day: compared by the task, never by the words.
  // Only on Overview, where that step stands; every other tab keeps the notice.
  const [asked] = useSearchParams(); const onLead = ['overview', ''].includes(asked.get('tab') ?? ''); const step = useCase(member.id).data?.lead?.link ?? null; const lead = onLead ? step : null;
  const today = useCase(member.id).data?.today ?? agencyToday();
  const holds = useHolds(member).filter((h) => h.kind !== 'Care team' && !(h.task_id && lead === `/tasks?task=${h.task_id}`))
    // A hold whose task is late says so where it stands and comes before the others: the task button counts it as late, and the page must show which one it is.
    .map((h) => ({ ...h, late: Boolean(h.due && h.due < today) })).sort((a, b) => Number(b.late) - Number(a.late))
    .map((h) => ({ tone: h.late ? 'bad' as const : 'warn' as const, title: h.late ? `${h.reason.replace(/\.$/, '')}. Late, due ${formatDate(h.due)}` : h.reason.replace(/\.$/, ''), why: [h.kind, h.owner].filter(Boolean).join(', '), action: h.link ? <Link to={h.link}><Button size="small">Open</Button></Link> : undefined }));
  // What can harm somebody stands in the head, once; how to reach the member safely opens from there.
  const look = useLookAt(member); const danger = Boolean(useOpenCrisis(member.id).data?.crisis);
  return <><Notice of={[...coverage.of, ...holds, ...look, duplicates.situation]} others={danger} />{coverage.window}{duplicates.window}</>;
}
