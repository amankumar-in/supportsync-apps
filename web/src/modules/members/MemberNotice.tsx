// What stands in the way on a member, in one box: coverage first by its own weight, then records that may be the same person.
import type { ObjectDef, RecordRow } from '../../lib/types';
import { Notice } from '../../ui/Page';
import { useDuplicateSituation } from '../crm/Duplicates';
import { useCoverageSituations } from '../eligibility/MemberCoverage';

export function MemberNotice({ def, member }: { def: ObjectDef; member: RecordRow }) {
  const coverage = useCoverageSituations(member); const duplicates = useDuplicateSituation(def, member);
  return <><Notice of={[...coverage.of, duplicates.situation]} />{coverage.window}{duplicates.window}</>;
}
