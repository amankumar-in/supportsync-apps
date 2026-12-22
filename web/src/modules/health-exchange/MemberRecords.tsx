// The member record's Outside records tab, and the member menu's share and open-in-app actions.
import { AppstoreOutlined, ShareAltOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Space } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordsTable } from './OutsideRecordsPage';
import { ShareSummary } from './ShareSummary';
import { UploadRecord } from './UploadRecord';

export function MemberRecordsTab({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const { message } = App.useApp(); const [show, setShow] = useState<'share' | 'upload' | null>(null);
  const q = useQuery({ queryKey: ['outside-records', 'member', member.id], queryFn: () => api<{ records: RecordRow[] }>(`/api/health-exchange/members/${member.id}/records`) }); const apps = useQuery({ queryKey: ['launchable-apps'], queryFn: () => api<{ apps: Array<{ id: string; name: string }> }>('/api/health-exchange/launchable'), staleTime: 300_000 }).data?.apps ?? [];
  const launch = async (id: string) => { const tab = window.open('', '_blank'); try { const { url } = await api<{ url: string }>(`/api/health-exchange/apps/${id}/launch`, { json: { member_id: member.id } }); if (tab) { tab.opener = null; tab.location.href = url; } else window.location.assign(url); } catch (e) { tab?.close(); void message.error(e instanceof ApiError ? e.message : 'The app could not be opened. Please try again.'); } };
  return (
    <>
      <div className="cp-bar"><span /><Space wrap>{apps.length > 0 && <Dropdown trigger={['click']} menu={{ items: apps.map((a) => ({ key: a.id, label: a.name })), onClick: ({ key }) => void launch(key) }}><Button icon={<AppstoreOutlined />}>Open in app</Button></Dropdown>}{can('disclosure.create') && <Button icon={<ShareAltOutlined />} onClick={() => setShow('share')}>Share health summary</Button>}{can('outside_record.create') && <Button type="primary" icon={<UploadOutlined />} onClick={() => setShow('upload')}>Upload record</Button>}</Space></div>
      <RecordsTable rows={q.data?.records ?? []} loading={q.isLoading} member />
      {show === 'share' && <ShareSummary memberId={member.id} onClose={() => setShow(null)} />}{show === 'upload' && <UploadRecord memberId={member.id} onClose={() => setShow(null)} />}
    </>
  );
}
