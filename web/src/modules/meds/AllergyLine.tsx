// The member's allergies where a medication is written or given. Silence must not read as "all clear": it says when allergies were never
// asked, with the way to record them, and what the drug families cannot compare.
import { Link } from 'react-router';

export interface Allergies { text: string; some: boolean; asked: boolean; by_hand: string | null }

/** `away` opens the health record beside a half written form, so that nothing typed is lost. */
export function AllergyLine({ a, memberId, away }: { a: Allergies; memberId: string; away?: boolean }) {
  return (
    <>
      <div className={a.some ? 'md-bad' : a.asked ? undefined : 'md-ask'}>{a.text}{!a.asked && <>. <Link to={`/o/member/${memberId}?tab=health&section=allergies`} target={away ? '_blank' : undefined} className="ss-nowrap">Record allergies</Link></>}</div>
      {a.by_hand && <div className="md-quiet">{a.by_hand}</div>}
    </>
  );
}
