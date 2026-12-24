// On what basis consent is given for this member today, and why (FORM-206). Nobody types it in: the server works it out.
// It stands on the member's Consents page, and can stand on a case with the member's id.
import { Card } from 'antd';
import { Side } from '../../ui/Page';
import '../../styles/consents.css';
import { useMeta } from '../../lib/meta';
import { useConsentOptions } from './data';

export function ConsentBasisPanel({ memberId, beside }: { memberId: string | null | undefined; /** Among the facts beside a record. */ beside?: boolean }) {
  const { can } = useMeta();
  const allowed = can('member.view') && can('consent.view');
  const { data } = useConsentOptions(memberId ?? undefined, allowed);
  if (!allowed || !data) return null;
  // Under a safety hold, and for care a minor consented to, nobody but the member is named.
  const people = data.member_only ? data.signers.filter((s) => s.kind === 'member') : data.signers;
  const list = data.nobody ? <p className="cn-basis-no">{data.nobody}</p> : <ul className="cn-basis">
    {people.map((s) => <li key={s.contact_id ?? 'member'}>{s.basis ?? <span className="cn-basis-no">{s.kind === 'helper' ? `${s.name}: cannot sign. ` : ''}{s.blocked}</span>}</li>)}
    {data.member_only && <li className="cn-basis-no">{data.member_only}</li>}
  </ul>;
  return beside ? <Side title="Consent basis">{list}</Side> : <Card className="cl-card cl-no-print" title="Consent basis">{list}</Card>;
}
