// What the plan's reference guide says about the Community Support of a case or referral: codes, quantities, durations and papers to attach. Guidance with its page, not confirmed with the plan,
// and nothing is stopped by it (PROG-140). What the agency entered on its own service line comes first. Precedent: CaseWorthy's authorization reference panel. Folded, because it is looked up and not worked.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import '../../styles/planforms.css';
import { Facts, Fold, Folds, Status } from '../../ui/Page';
import { act } from '../cards/data';

interface Limit { name: string; code: string; modifier: string; quantity: string; duration: string }
export interface PlanGuide {
  own: { limits: string | null; attachments: string | null; source: string; date: string; document_id: string | null } | null;
  shipped: { service: string; plan: string; title: string; edition: string; page: number; url: string; read_on: string; renewal: string; limits: Limit[]; attachments: Array<{ when: string; items: string[] }>; note: string | null } | null;
}
export const hasGuide = (g: PlanGuide | null | undefined) => Boolean(g?.own ?? g?.shipped);
export function GuideFold({ guide }: { guide: PlanGuide }) {
  const { own, shipped: g } = guide; const summary = <Status tone="warn">Not confirmed</Status>;
  if (own) return <Fold title="Plan’s guide" summary={summary}><Facts items={[own.limits && ['Limits', <span className="l-any l-preline">{own.limits}</span>], own.attachments && ['Attachments', <span className="l-any l-preline">{own.attachments}</span>], ['Guide', <>{own.document_id ? <Link to={`/o/document/${own.document_id}`}>{own.source}</Link> : own.source}, {formatDate(own.date)}</>]]} /></Fold>;
  if (!g) return null;
  return (
    <Fold title="Plan’s guide" summary={summary}>
      <Facts items={g.limits.map((l) => [l.name, <>{l.code} {l.modifier}: {l.quantity}<small className="l-quiet l-block">Duration: {l.duration}</small></>])} />
      {g.attachments.map((a) => <div key={a.when} className="ss-gap-top"><strong>Attach: {a.when.toLowerCase()}</strong><ul className="pf-guide-list">{a.items.map((x) => <li key={x}>{x}</li>)}</ul></div>)}
      <p>{g.note && `${g.note} `}{g.renewal}</p>
      <p><a href={g.url} target="_blank" rel="noreferrer">{g.title}</a>, {g.edition}, page {g.page}. Read on {formatDate(g.read_on)}. Confirm with {g.plan} before you rely on it.</p>
    </Fold>
  );
}
export function ServiceGuide({ referralId }: { referralId: string }) {
  const q = useQuery({ queryKey: ['service-guide', referralId], queryFn: () => act<PlanGuide>('get_service_authorization_guide', { referral_id: referralId }) });
  return q.data && hasGuide(q.data) ? <Folds><GuideFold guide={q.data} /></Folds> : null;
}
