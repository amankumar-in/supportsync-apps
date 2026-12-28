// Supervision: what waits for review, the people somebody supervises, their sessions and hours, caseloads, and documentation that is due.
// The list and what is open in it stand side by side, as in Plane's intake (https://mobbin.com/screens/8fc2f1e4-16c1-414b-9cfd-abe902a74c9d).
import { Fragment } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { PartsFrame } from '../../../platform/PartsFrame';
import { States } from '../../../platform/Views';
import { Loading } from '../../workforce/people/helpers';
import { useWorkforce } from '../../workforce/people/shared';
import { Hours } from '../../workforce/supervision/Hours';
import { Supervisees } from '../../workforce/supervision/Supervisees';
import type { Overview } from '../../workforce/supervision/shared';
import { Caseload } from './Caseload';
import { Documentation } from './Documentation';
import { ReviewQueue } from './ReviewQueue';
import { Sessions } from './Sessions';

export function SupervisionPage() {
  const { can, meta } = useMeta();
  const [params, setParams] = useSearchParams();
  const supervisor = can('notes.cosign');
  const overview = useWorkforce<Overview>('supervision'); const cards = overview.data?.cards ?? [];
  const mine = cards.some((c) => c.user_id === meta.user.id); const others = cards.some((c) => c.user_id !== meta.user.id);
  const flagged = cards.filter((c) => c.user_id !== meta.user.id && c.flags.length > 0).length;
  const go = (key: string, person?: string) => setParams({ tab: key, ...(person && person !== meta.user.id ? { person } : {}) }, { replace: true });
  const items = [
    ...(can('review_item.view') ? [{ value: 'queue', label: supervisor ? 'Review queue' : 'Submitted for review', bare: true, body: () => <ReviewQueue /> }] : []),
    ...(others || can('workforce.manage') ? [{ value: 'supervisees', label: 'Supervisees', count: flagged, late: flagged > 0, bare: true, body: () => <Loading query={overview}>{(d) => <Supervisees overview={d} onHours={(id) => go('hours', id)} />}</Loading> }] : []),
    { value: 'sessions', label: 'Sessions', body: () => <Sessions supervises={cards.filter((c) => c.supervisors.some((s) => s.user_id === meta.user.id)).map((c) => c.user_id)} /> },
    ...(mine || others || can('supervision_hours.view') ? [{ value: 'hours', label: 'Hours', body: () => <Loading query={overview}>{(d) => <Hours overview={d} />}</Loading> }] : []),
    ...(can('episode.view') ? [{ value: 'caseload', label: supervisor ? 'Caseloads' : 'My caseload', body: () => <Caseload /> }] : []),
    ...(can('note.view') ? [{ value: 'documentation', label: 'Documentation due', body: () => <Documentation /> }] : []),
  ];
  const at = items.find((i) => i.value === params.get('tab')) ?? items[0]!;
  return <PartsFrame title="Supervision" bare={at.bare} between={<States value={at.value} options={items} go={(key) => go(key)} />}><Fragment key={at.value}>{at.body()}</Fragment></PartsFrame>;
}

/** The address of the hours page before the two became one. */
export function OldSupervision() {
  const [params] = useSearchParams(); const person = params.get('person'); const tab = params.get('tab');
  return <Navigate replace to={`/supervision?tab=${tab === 'supervisees' || tab === 'supervisors' ? 'supervisees' : 'hours'}${person ? `&person=${person}` : ''}`} />;
}
