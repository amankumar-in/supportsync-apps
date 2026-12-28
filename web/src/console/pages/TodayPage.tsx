// What waits for this Operator, by what has to happen next. A click opens the page where it is settled. Precedents: Linear's inbox, Stripe's "Things to do".
import { useQueryClient } from '@tanstack/react-query';
import { Button, Space } from 'antd';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { ReadAloud } from '../../platform/ReadAloud';
import { Choose } from '../../ui/Choose';
import { MoreActions, Nothing, Notice, Page, Section, Status } from '../../ui/Page';
import { capi, useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

type Group = 'now' | 'approval' | 'week' | 'agency' | 'later';
interface Item { key: string; group: Group; title: string; why?: string | null; to: string; agency?: string | null; due?: string | null; since?: string | null; owner?: string | null; mine?: boolean; tone?: 'bad' | 'warn' | null }
interface Today { today: string; items: Item[]; missing: string[]; covers: Array<{ id: string; name: string; until: string; lacks: string[] }>; brief: string; mail: { on: boolean; possible: boolean } }
const GROUPS: Array<[Group, string]> = [['now', 'Needs you now'], ['approval', 'Waiting for your approval'], ['week', 'Due this week'], ['agency', 'Waiting on an agency'], ['later', 'Later']];

export function TodayPage() {
  const query = useConsole<Today>(['today'], '/api/console/today', { refetchInterval: 5 * 60_000 }); const client = useQueryClient(); const { save, problem } = useSave(); const [params, setParams] = useSearchParams(); const all = params.get('show') === 'all';
  // The number in the menu counts what came since this person last looked, so looking is what clears it.
  const shown = query.data?.items.map((i) => i.key).join('\n');
  useEffect(() => { if (shown === undefined) return; void capi('/api/console/today/seen', { json: { keys: shown ? shown.split('\n') : [] } }).then(() => client.setQueryData(['console', 'today-count'], { fresh: 0 })).catch(() => undefined); }, [shown, client]);
  const d = query.data;
  return (
    <Page>
      <PageHead title="Today" actions={d && <Space>
        <ReadAloud text={d.brief} language="en" start="Read it to me" stop="Stop" size="middle" />
        {(d.mail.possible || d.mail.on) && <MoreActions items={[{ key: 'mail', label: d.mail.on ? 'Stop the morning email' : 'Email me on weekday mornings', onClick: () => void save('/api/console/today/brief', 'POST', { on: !d.mail.on }, d.mail.on ? 'Morning email turned off' : 'Morning email turned on') }]} />}
      </Space>} />
      <Problem error={problem} />
      <QueryState query={query}>{(t) => {
        const mine = t.items.filter((i) => i.mine); const rows = all ? t.items : mine;
        return <>
          <Notice of={[t.missing.length > 0 && { tone: 'warn', title: `Could not be loaded: ${t.missing.join(', ')}`, why: 'Something may wait there that is not on this list.', action: <Button size="small" onClick={() => void query.refetch()}>Try again</Button> },
            ...t.covers.map((c) => ({ tone: 'info' as const, title: `You cover for ${c.name} until ${formatDate(c.until)}`, why: c.lacks.length ? `You cannot settle what needs: ${c.lacks.join('; ')}.` : undefined }))]} />
          <div className="ss-list-toolbar"><Choose view label="Whose" value={all ? 'all' : 'mine'} onChange={(v) => setParams(v === 'all' ? { show: 'all' } : {}, { replace: true })} options={[{ value: 'mine', label: `Mine (${mine.length})` }, { value: 'all', label: `All (${t.items.length})` }]} /></div>
          {!rows.length && <Nothing title={t.missing.length ? 'Nothing in the parts that could be loaded' : all ? 'Nothing waits' : 'Nothing waits for you'} action={!all && t.items.length > 0 ? <Button onClick={() => setParams({ show: 'all' }, { replace: true })}>Show all</Button> : undefined} />}
          {GROUPS.map(([group, label]) => { const of = rows.filter((i) => i.group === group); return of.length > 0 && <Section key={group} title={label} count={of.length}>
            <DataTable<Item> rowKey="key" showHeader={false} pagination={{ pageSize: 25, hideOnSinglePage: true }} dataSource={of} opens={{ to: (i) => i.to }} cards={['Agency', 'When', 'Owner']} columns={[
              { title: 'What', render: (_, i) => <><strong>{i.title}</strong>{i.why && <div className="pc-quiet">{i.why}</div>}</> },
              { title: 'Agency', width: '22%', render: (_, i) => i.agency },
              { title: 'Owner', width: '16%', render: (_, i) => i.owner },
              { title: 'When', width: '18%', render: (_, i) => <When i={i} today={t.today} /> },
            ]} /></Section>; })}
        </>;
      }}</QueryState>
    </Page>
  );
}
/** The day it is due, or since when it waits. Late is said once, in the color of the row's tone. */
function When({ i, today }: { i: Item; today: string }) {
  if (i.due) return i.due < today ? <Status tone="bad">Late since {formatDate(i.due)}</Status> : i.due === today ? <Status tone="warn">Due today</Status> : <>{i.group === 'later' ? '' : 'Due '}{formatDate(i.due)}</>;
  const words = i.since ? `Since ${formatDate(i.since)}` : ''; return i.tone && words ? <Status tone={i.tone}>{words}</Status> : <>{words}</>;
}
