// What stands in the way on a member, in one box under the head and nowhere else: coverage first by its own weight, what holds the case back
// (each with the page that solves it), then records that may be the same person.
import type { ObjectDef, RecordRow } from '../../lib/types';
import { Notice } from '../../ui/Page';
import { useDuplicateSituation } from '../crm/Duplicates';
import { useCoverageSituations } from '../eligibility/MemberCoverage';
import { Link } from 'react-router';
import { Button } from 'antd';
import { useHolds } from './case';
import { useLookAt } from './Head';

export function MemberNotice({ def, member }: { def: ObjectDef; member: RecordRow }) {
  const coverage = useCoverageSituations(member); const duplicates = useDuplicateSituation(def, member);
  // A seat of the care team that is empty is said in the care team, where it is filled.
  const holds = useHolds(member).filter((h) => h.kind !== 'Care team').map((h) => ({ tone: 'warn' as const, title: h.reason.replace(/\.$/, ''), why: [h.kind, h.owner].filter(Boolean).join(', '), action: h.link ? <Link to={h.link}><Button size="small">Open</Button></Link> : undefined }));
  // What can harm somebody stands in the head, once; how to reach the member safely opens from there.
  const look = useLookAt(member);
  return <><Notice of={[...coverage.of, ...holds, ...look, duplicates.situation]} />{coverage.window}{duplicates.window}</>;
}
