// What a member was given from the directory, when, how and by whom. Each program can become a referral from here (EXCH-190).
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Head, Nothing, Page } from '../../ui/Page';
import { errorText } from '../clinical/api';
import { usePickLabel } from '../clinical/shared';
import { MemberFacts } from '../members/Head';
import { paperPath } from './Dialogs';
import { ReferToListing } from './DirectoryPage';
import './data';

export function SharedPage() {
  const { id = '' } = useParams(); const { can, personName } = useMeta(); const label = usePickLabel(); const q = useRecord('resource_share', id); const items = (q.data?.items as string[] | null) ?? []; const rows = useRecords('resource', { filters: [{ field: 'id', op: 'in', value: items }], pageSize: 50 }, items.length > 0); const [refer, setRefer] = useState<RecordRow | null>(null);
  if (q.isLoading) return <Page><Head title="Shared resources" /><Skeleton active /></Page>; const s = q.data; if (!s) return <Page><Head title="Shared resources" /><Nothing title="This entry could not be opened">{errorText(q.error)}</Nothing></Page>;
  const member = { id: String(s.member_id), name: s._labels?.member_id ?? '' };
  return (
    <Page>
      <Head title="Shared resources" back={{ to: `/o/member/${member.id}`, label: member.name }} about={<span className="pg-who"><Link to={`/o/member/${member.id}`}>{member.name}</Link><MemberFacts id={member.id} /><span>{[label('resource_share_method', s.method), formatDateTime(s.shared_at), s._labels?.shared_by ?? personName(String(s.shared_by)), label('language', s.language)].filter(Boolean).join(' · ')}</span></span>} actions={<Button href={paperPath(s.id)} target="_blank" rel="noopener">Print</Button>} />
      <DataTable<RecordRow> rowKey="id" loading={rows.isLoading} dataSource={rows.data?.records ?? []} pagination={false} cards={['city', 'phone']} locale={{ emptyText: 'No listings' }} opens={{ to: (r) => `/directory/${r.id}?member=${member.id}` }} columns={[
        { title: 'Program', key: 'name', render: (_, r) => <b>{String(r.name)}</b> }, { title: 'City', key: 'city', render: (_, r) => String(r.city ?? '') }, { title: 'New clients', key: 'accepting', render: (_, r) => label('resource_accepting', r.accepting) }, ...(can('referral_out.create') ? [{ title: '', key: 'do', align: 'right' as const, render: (_: unknown, r: RecordRow) => r.status === 'active' && <Button size="small" onClick={() => setRefer(r)}>New referral</Button> }] : []),
      ]} />
      {refer && <ReferToListing listing={{ id: refer.id, name: String(refer.name), organization_id: refer.organization_id as string | null, organization: refer._labels?.organization_id }} member={member} episodeId={s.episode_id as string | null} onClose={() => setRefer(null)} />}
    </Page>
  );
}
