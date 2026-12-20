// Supervision and review: the review queue, caseloads per care manager, documentation that is due and supervision session notes.
import { Tabs } from 'antd';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { PageHead } from '../shared';
import { Caseload } from './Caseload';
import { Documentation } from './Documentation';
import { ReviewQueue } from './ReviewQueue';
import { Sessions } from './Sessions';

export function SupervisionPage() {
  const { can } = useMeta();
  const [params, setParams] = useSearchParams();
  const supervisor = can('notes.cosign');
  const tab = params.get('tab') ?? 'queue';
  return (
    <div className="ss-page cls-page">
      <PageHead title="Supervision and review" sub={supervisor ? 'Work waiting for your review, your team’s caseloads and supervision notes.' : 'What you have sent for review, your caseload and your supervision notes.'} />
      <Tabs
        activeKey={tab} destroyOnHidden
        onChange={(key) => setParams(key === 'queue' ? {} : { tab: key }, { replace: true })}
        items={[
          { key: 'queue', label: supervisor ? 'Review queue' : 'Sent for review', children: <ReviewQueue /> },
          ...(can('episode.view') ? [{ key: 'caseload', label: supervisor ? 'Caseloads' : 'My caseload', children: <Caseload /> }] : []),
          ...(can('note.view') ? [{ key: 'documentation', label: 'Documentation due', children: <Documentation /> }] : []),
          { key: 'sessions', label: 'Supervision sessions', children: <Sessions /> },
        ]}
      />
    </div>
  );
}
