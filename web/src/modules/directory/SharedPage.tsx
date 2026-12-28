// What a member was given from the directory, when, how and by whom. Each program can become a referral from here (EXCH-190).
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { belongsTo } from '../../lib/belongs';
import { useWayBack } from '../../lib/way-back';
import { Rows } from '../../ui/Cards';
import { Head, Nothing, Page, Panel } from '../../ui/Page';
import { errorText } from '../clinical/api';
import { usePickLabel } from '../clinical/shared';
import { MemberFacts } from '../members/Head';
import { paperPath } from './Dialogs';
import { ReferToListing } from './DirectoryPage';
import './data';

export function SharedPage() {
  const { id = '' } = useParams(); const { can, personName } = useMeta(); const label = usePickLabel(); const q = useRecord('resource_share', id); const items = (q.data?.items as string[] | null) ?? []; const rows = useRecords('resource', { filters: [{ field: 'id', op: 'in', value: items }], pageSize: 50 }, items.length > 0); const [refer, setRefer] = useState<RecordRow | null>(null);
  const back = useWayBack(belongsTo(q.data, can, 'resource_share') ?? { to: '/directory', label: 'Directory' });
  if (q.isLoading) return <Page><Head title="Shared resources" /><Skeleton active /></Page>; const s = q.data; if (!s) return <Page><Head title="Shared resources" /><Nothing title="This entry could not be opened">{errorText(q.error)}</Nothing></Page>;
  const member = { id: String(s.member_id), name: s._labels?.member_id ?? '' };
  return (
    <Page cards>
      <Head title="Shared resources" back={back} about={<span className="pg-who"><Link to={`/o/member/${member.id}`}>{member.name}</Link><MemberFacts id={member.id} /><span>{[label('resource_share_method', s.method), formatDateTime(s.shared_at), s._labels?.shared_by ?? personName(String(s.shared_by)), label('language', s.language)].filter(Boolean).join(', ')}</span></span>} actions={<Button href={paperPath(s.id)} target="_blank" rel="noopener">Print</Button>} />
      <Panel title="What was given" count={items.length || undefined}>{rows.isLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : !rows.data?.records.length ? <Nothing title="None of these places is listed any more." /> : <Rows items={rows.data.records.map((r) => ({ key: r.id, icon: 'place', to: `/directory/${r.id}?member=${member.id}`, title: String(r.name), note: [r.city, r.accepting && `New clients: ${label('resource_accepting', r.accepting)}`].filter(Boolean).join('. '), actions: can('referral_out.create') && r.status === 'active' && <Button size="small" onClick={() => setRefer(r)}>New referral</Button> }))} />}</Panel>
      {refer && <ReferToListing listing={{ id: refer.id, name: String(refer.name), organization_id: refer.organization_id as string | null, organization: refer._labels?.organization_id }} member={member} episodeId={s.episode_id as string | null} onClose={() => setRefer(null)} />}
    </Page>
  );
}
