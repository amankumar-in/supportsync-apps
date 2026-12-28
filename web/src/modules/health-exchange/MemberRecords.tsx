// Records about a member that came from other places, opened alone from the end of the health record: each with how much of it still waits for a decision, and the way to add one. The
// summary the agency sends to others, and the apps that open with this member, are asked for here too. Precedent: Epic's Care Everywhere list on a chart.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { count, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { PlaceActions } from '../../platform/Places';
import type { RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing } from '../../ui/Page';
import { line, Mark, Newest } from '../clinical/chart/kit';
import { ShareSummary } from './ShareSummary';
import { UploadRecord } from './UploadRecord';

export function MemberRecordsTab({ member }: { member: RecordRow }) {
  const { can, personName } = useMeta(); const { message } = App.useApp(); const [sharing, setSharing] = useState(false); const [adding, closeAdd, openAdd] = useAsked('record');
  const q = useQuery({ queryKey: ['outside-records', 'member', member.id], queryFn: () => api<{ records: RecordRow[] }>(`/api/health-exchange/members/${member.id}/records`) }); const apps = useQuery({ queryKey: ['launchable-apps'], queryFn: () => api<{ apps: Array<{ id: string; name: string }> }>('/api/health-exchange/launchable'), staleTime: 300_000 }).data?.apps ?? [];
  const launch = async (app: string) => { const tab = window.open('', '_blank'); try { const { url } = await api<{ url: string }>(`/api/health-exchange/apps/${app}/launch`, { json: { member_id: member.id } }); if (tab) { tab.opener = null; tab.location.href = url; } else window.location.assign(url); } catch (e) { tab?.close(); void message.error(e instanceof ApiError ? e.message : 'The app could not be opened. Try again.'); } };
  const may = can('outside_record.create'); const rows = q.data?.records ?? []; const open = rows.filter((r) => ['unmatched', 'review'].includes(String(r.status))); const rest = rows.filter((r) => !open.includes(r));
  const row = (r: RecordRow, i: number): RowItem => ({ key: r.id, icon: 'file', tone: open.includes(r) ? 'coral' : 'none', next: i === 0 && open.includes(r), to: `/clinical/outside-records/${r.id}`, title: String(r.title ?? r.number ?? 'Record'), note: line(r.sender, r.document_date ? formatDate(r.document_date) : `received ${formatDate(r.received_at)}`, r.owner_user_id && `${personName(r.owner_user_id as string)} reviews it`), end: Number(r.to_review ?? 0) > 0 && open.includes(r) ? `${count(Number(r.to_review), 'entry', 'entries')} to decide` : <Mark list="outside_record_status" value={r.status} /> });
  return (
    <div className="mhl">
      <PlaceActions>
        <MoreActions label="More for outside records" items={[...apps.map((a) => ({ key: a.id, label: `Open in ${a.name}`, onClick: () => void launch(a.id) })), { key: 'all', label: <Link to="/clinical/outside-records">Outside records of all members</Link> }]} />
        {can('disclosure.create') && <Button icon={<Icon name="referrals" />} onClick={() => setSharing(true)}>Share health summary</Button>}{may && <Button type="primary" icon={<Icon name="upload" />} onClick={openAdd}>Upload record</Button>}
      </PlaceActions>
      {q.error && !q.data ? <Nothing title="The records could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : !q.data ? <Skeleton active paragraph={{ rows: 4 }} />
        : !rows.length ? <Nothing title="No records from other places yet" action={may ? <Button onClick={openAdd}>Upload record</Button> : undefined}>A hospital or clinic can send one, or you upload the file the member brings.</Nothing>
          : <div>{open.length > 0 && <p className="mhl-more is-first">{count(open.length, 'record waits', 'records wait')} for a review. Nothing goes into the health record until somebody chooses it.</p>}<Newest label="Records from other places" items={[...open, ...rest].map(row)} /></div>}
      {sharing && <ShareSummary memberId={member.id} onClose={() => setSharing(false)} />}{adding && may && <UploadRecord memberId={member.id} onClose={closeAdd} />}
    </div>
  );
}
