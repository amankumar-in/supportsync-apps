// Supervision: what waits for review, the people somebody supervises, their sessions and hours, caseloads, and documentation that is due.
import { Tabs } from 'antd';
import { Navigate, useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { Count } from '../../../ui/Page';
import { Loading } from '../../workforce/people/helpers';
import { StaffPageFrame, useWorkforce } from '../../workforce/people/shared';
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
    ...(can('review_item.view') ? [{ key: 'queue', label: supervisor ? 'Review queue' : 'Submitted for review', children: <ReviewQueue /> }] : []),
    ...(others || can('workforce.manage') ? [{ key: 'supervisees', label: <>Supervisees{flagged > 0 && <Count n={flagged} tone="fresh" />}</>, children: <Loading query={overview}>{(d) => <Supervisees overview={d} onHours={(id) => go('hours', id)} />}</Loading> }] : []),
    { key: 'sessions', label: 'Sessions', children: <Sessions supervises={cards.filter((c) => c.supervisors.some((s) => s.user_id === meta.user.id)).map((c) => c.user_id)} /> },
    ...(mine || others || can('supervision_hours.view') ? [{ key: 'hours', label: 'Hours', children: <Loading query={overview}>{(d) => <Hours overview={d} />}</Loading> }] : []),
    ...(can('episode.view') ? [{ key: 'caseload', label: supervisor ? 'Caseloads' : 'My caseload', children: <Caseload /> }] : []),
    ...(can('note.view') ? [{ key: 'documentation', label: 'Documentation due', children: <Documentation /> }] : []),
  ];
  const tab = params.get('tab') ?? 'queue'; const at = items.some((i) => i.key === tab) ? tab : items[0]!.key;
  return <StaffPageFrame title="Supervision"><Tabs activeKey={at} destroyOnHidden onChange={(key) => go(key)} items={items} /></StaffPageFrame>;
}

/** The address of the hours page before the two became one. */
export function OldSupervision() {
  const [params] = useSearchParams(); const person = params.get('person'); const tab = params.get('tab');
  return <Navigate replace to={`/supervision?tab=${tab === 'supervisees' || tab === 'supervisors' ? 'supervisees' : 'hours'}${person ? `&person=${person}` : ''}`} />;
}
