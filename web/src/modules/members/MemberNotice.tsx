// What stands in the way on a member, in one box under the head and nowhere else: coverage first by its own weight, what holds the case back
// (each with the page that solves it), then records that may be the same person.
import { formatPhone } from '../../lib/format';
import type { ObjectDef, RecordRow } from '../../lib/types';
import { Notice } from '../../ui/Page';
import { useDuplicateSituation } from '../crm/Duplicates';
import { useCoverageSituations } from '../eligibility/MemberCoverage';
import { Link } from 'react-router';
import { Button } from 'antd';
import { useHolds } from './case';

export function MemberNotice({ def, member }: { def: ObjectDef; member: RecordRow }) {
  const coverage = useCoverageSituations(member); const duplicates = useDuplicateSituation(def, member);
  // A seat of the care team that is empty is said in the care team, where it is filled.
  const holds = useHolds(member).filter((h) => h.kind !== 'Care team').map((h) => ({ tone: 'warn' as const, title: h.reason.replace(/\.$/, ''), why: [h.kind, h.owner].filter(Boolean).join(', '), action: h.link ? <Link to={h.link}><Button size="small">Open</Button></Link> : undefined }));
  // How it is safe to reach this member, said before anybody does (COMP-160).
  const rules = [
    typeof member.safe_phone === 'string' && member.safe_phone && `Safe number ${formatPhone(member.safe_phone)}.`,
    member.ok_voicemail === false && 'No voicemail.', member.unsafe_to_text === true && 'Unsafe to text.',
    typeof member.quiet_start === 'string' && typeof member.quiet_end === 'string' && `No messages from ${member.quiet_start.slice(0, 5)} to ${member.quiet_end.slice(0, 5)}.`,
    member.confidential_address === true && 'The address is confidential: never say it, and never ask why.', member.discreet_notices === true && 'Notices say nothing about care.',
  ].filter(Boolean).join(' ');
  const safety = Boolean(member.safety_hold || member.unsafe_to_text || member.confidential_address) && { tone: 'warn' as const, title: member.safety_hold ? 'Safety hold: use caution when contacting' : 'Use caution when contacting', why: rules || 'Read the Safety section before you call or write.' };
  return <><Notice of={[safety, ...coverage.of, ...holds, duplicates.situation]} />{coverage.window}{duplicates.window}</>;
}
