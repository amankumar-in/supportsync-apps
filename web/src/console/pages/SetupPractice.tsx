// The practice run of an agency before go-live: each step from the referral to the claim, ready or missing, and where it is settled. It reads settings only.
import { Button, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Section } from '../../ui/Page';
import { useConsole } from '../api';
import { QueryState, Status } from '../bits';
import { WHO } from './SetupReceipt';

interface Check { key: string; group: string; label: string; ready: boolean; text: string; who: 'agency' | 'supportsync'; to: string | null; path: string | null }
interface Run { ran: string; live: boolean; app: string; checks: Check[]; ready: number; missing: number }

export function SetupPractice({ id }: { id: string }) {
  const [asked, setAsked] = useState(false); const query = useConsole<Run>(['agency', id, 'practice-run'], `/api/console/agencies/${id}/practice-run`, { enabled: asked, gcTime: 0 });
  return (
    <Section title="Practice run" extra={<Button size="small" loading={query.isFetching} onClick={() => (asked ? void query.refetch() : setAsked(true))}>{asked ? 'Run again' : 'Run'}</Button>}>
      {!asked ? <p>Checks the way from the referral to the claim. Nothing is sent.</p> : <QueryState query={query}>{(r) => (r.live ? <p>The agency is live. Its state is on Readiness.</p> : <>
        <p>{r.missing ? `${r.missing} missing, ${r.ready} ready` : `All ${r.ready} ready`}, {formatDate(r.ran)}</p>
        <DataTable<Check> cards={['State', 'Found', 'Who']} rowKey="key" dataSource={[...r.checks].sort((a, b) => Number(a.ready) - Number(b.ready))} opens={{ to: (c) => c.to }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'Nothing to check' }} columns={[
          { title: 'Step', render: (_, c) => <><strong>{c.label}</strong><br /><Typography.Text type="secondary">{c.group}</Typography.Text></> }, { title: 'State', render: (_, c) => <Status tone={c.ready ? 'good' : 'warn'}>{c.ready ? 'Ready' : 'Missing'}</Status> }, { title: 'Found', dataIndex: 'text' },
          { title: 'Who', render: (_, c) => (c.ready ? '' : WHO[c.who]) }, { title: 'Where', render: (_, c) => (c.ready ? '' : c.to ? <Link to={c.to}>Open</Link> : c.path && <Typography.Text copyable={{ text: `${r.app}${c.path}`, tooltips: ['Copy link for the agency', 'Copied'] }}>Link for the agency</Typography.Text>) },
        ]} />
      </>)}</QueryState>}
    </Section>
  );
}
