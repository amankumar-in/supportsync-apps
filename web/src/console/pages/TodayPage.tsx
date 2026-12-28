// What waits for this Operator, by what has to happen next. A click opens the page where it is settled. Precedents: Linear's inbox, Stripe's "Things to do".
import { useQueryClient } from '@tanstack/react-query';
import { Button, Space } from 'antd';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { ReadAloud } from '../../platform/ReadAloud';
import { Rows } from '../../ui/Cards';
import { ListViews } from '../../ui/ListBar';
import { MoreActions, Nothing, Notice, Page, Panel } from '../../ui/Page';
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
    <Page cards sheet className="lk">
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
          <ListViews label="Whose work" items={[{ key: 'mine', label: 'Mine', count: mine.length, on: !all, onPick: () => setParams({}, { replace: true }) }, { key: 'all', label: 'Everyone’s', count: t.items.length, on: all, onPick: () => setParams({ show: 'all' }, { replace: true }) }]} />
          {!rows.length && <Panel><Nothing sign="check" title={t.missing.length ? 'Nothing in the parts that could be loaded' : all ? 'Nothing waits' : 'Nothing waits for you'} action={!all && t.items.length > 0 ? <Button onClick={() => setParams({ show: 'all' }, { replace: true })}>Show everyone’s</Button> : undefined} /></Panel>}
          {GROUPS.map(([group, label]) => { const of = rows.filter((i) => i.group === group); return of.length > 0 && <Part key={group} title={label} of={of} today={t.today} owners={all} />; })}
        </>;
      }}</QueryState>
    </Page>
  );
}
/** One group of the day: what it is, under it why and where, at the end its day. Late is said once, in red. */
function Part({ title, of, today, owners }: { title: string; of: Item[]; today: string; owners: boolean }) {
  const [most, setMost] = useState(25);
  const when = (i: Item) => (i.due ? (i.due < today ? `Late since ${formatDate(i.due)}` : i.due === today ? 'Due today' : `Due ${formatDate(i.due)}`) : i.since ? `Since ${formatDate(i.since)}` : undefined);
  return (
    <Panel title={title} count={of.length}>
      <Rows label={title} items={of.slice(0, most).map((i) => ({ key: i.key, title: i.title, note: [i.agency, i.why, owners && i.owner].filter(Boolean).join(' · ') || undefined, end: when(i), late: Boolean(i.due && i.due < today) || i.tone === 'bad', to: i.to }))} />
      {of.length > most && <Button type="link" onClick={() => setMost(most + 25)}>Show more ({of.length - most})</Button>}
    </Panel>
  );
}
