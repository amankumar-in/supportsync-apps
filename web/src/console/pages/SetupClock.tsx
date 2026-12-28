// How long an agency has been in onboarding, whom the days waited for, when it will go live, and the list of what waits for the agency.
import { App, Button } from 'antd';
import { count, formatDate } from '../../lib/format';
import { Facts, Fold, Nothing, Section, Status } from '../../ui/Page';
import { useConsole } from '../api';
import { QueryState } from '../bits';

type Holder = 'agency' | 'supportsync' | 'other' | 'hold' | 'none';
interface Clock { status: string; startedOn: string; targetOn: string | null; days: number; split: { agency: number; supportsync: number; other: number; hold: number; counted: number; from: string | null }; before: number; now: { party: Holder; title: string | null; since: string } | null; forecast: { on: string | null; late: number; risk: boolean; why: string }; waits: Array<{ party: Holder; title: string | null; from: string; to: string | null; days: number }> }
interface Waiting { items: Array<{ title: string; due: string | null; late: boolean; path: string | null; outside: boolean }>; text: string; page: string }
const HOLDER: Record<Holder, string> = { agency: 'Agency', supportsync: 'SupportSync', other: 'Another office', hold: 'On hold', none: 'Nobody' };

export function SetupClock({ id }: { id: string }) {
  const { message } = App.useApp(); const query = useConsole<{ clock: Clock | null; waiting: Waiting }>(['agency', id, 'onboarding-clock'], `/api/console/agencies/${id}/onboarding-clock`);
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); void message.success('List copied'); } catch { void message.error('The browser did not allow copying.'); } };
  return <QueryState query={query}>{({ clock: c, waiting }) => <>
    {c && <Section title="Time to go-live">
      <Facts items={[
        ['Since the start', `${count(c.days, 'day')}, from ${formatDate(c.startedOn)}`], ['Waited for SupportSync', count(c.split.supportsync, 'day')], ['Waited for the agency', count(c.split.agency, 'day')], ['Waited for others', count(c.split.other, 'day')], c.split.hold > 0 && ['On hold', count(c.split.hold, 'day')],
        c.before > 0 && ['Not recorded', `${count(c.before, 'day')}. Counted from ${formatDate(c.split.from)}`], c.now && ['Waiting now', `${HOLDER[c.now.party]}${c.now.title ? `: ${c.now.title}` : ''}, since ${formatDate(c.now.since)}`],
        ['Go-live forecast', <>{c.forecast.on ? formatDate(c.forecast.on) : 'No date'} {c.forecast.risk && <Status tone="warn">At risk</Status>}<br />{c.forecast.why}</>],
      ]} />
      {c.waits.length > 0 && <Fold title="Where the days went"><ul className="pc-plain">{c.waits.map((w, i) => <li key={i}>{HOLDER[w.party]}: {w.title ?? 'On hold'}, {count(w.days, 'day')} from {formatDate(w.from)}</li>)}</ul></Fold>}
    </Section>}
    <Section title="Waiting for the agency" count={waiting.items.length} extra={waiting.items.length > 0 && <Button size="small" onClick={() => void copy(waiting.text)}>Copy list</Button>}>
      {waiting.items.length === 0 ? <Nothing title="Nothing waits for the agency" /> : <Fold title="Open steps" summary={waiting.items[0]!.title}><ul className="pc-plain">{waiting.items.map((x) => <li key={x.title}>{x.title}{x.due ? `, ${formatDate(x.due)}` : ''} {x.late && <Status tone="bad">Late</Status>}</li>)}</ul></Fold>}
    </Section>
  </>}</QueryState>;
}
