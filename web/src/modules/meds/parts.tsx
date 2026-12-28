// Small parts the medication and order screens share: the status word, a late mark, the head of a page about a member, what
// happened to a record step by step, its files and history, and what a page says when it cannot be read.
import { App, Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError, download, isMissing } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { RecordHistory } from '../../platform/RecordPage';
import { Icon } from '../../ui/Icon';
import { Fold, Folds, Head, Nothing, Page, Panel, Status, type Tone } from '../../ui/Page';
import type { Allergies } from './AllergyLine';
import type { StepLine } from '../compliance/types';
import { RecordFiles } from '../documents/files/RecordFiles';
import { MemberFacts } from '../members/Head';
import { AskAdmin } from '../../platform/denied';

/** The colors of the drop-down lists, said as the tones of a status. */
const TONES: Record<string, Tone> = { red: 'bad', gold: 'warn', orange: 'warn', green: 'good', blue: 'info', geekblue: 'info', purple: 'info' };

/** A value of a list as a status word. Nothing for an empty value. */
export function MedStatus({ list, value, tone }: { list: string; value: unknown; tone?: Tone }) {
  const { option } = useMeta(); if (!value) return null; const o = option(list, value);
  return <Status tone={tone ?? TONES[o?.color ?? ''] ?? 'none'}>{o?.label ?? String(value)}</Status>;
}

/** Late work: the words with a clock, never a color alone. */
export const Late = ({ children = 'Overdue' }: { children?: ReactNode }) => <Status tone="bad"><Icon name="late" size={12} /> {children}</Status>;

export const problem = (e: unknown, otherwise = 'Could not save. Try again.') => (e instanceof ApiError ? e.message : otherwise);

/** Downloads a file and says why when it cannot. */
export function useFile() {
  const { message } = App.useApp();
  return (path: string) => void download(path).catch((e: unknown) => message.error(problem(e, 'The download failed. Try again.')));
}

/** The line under the title of a page about one member: who, born when, allergic to what. */
export function About({ id, name, tab, asked, children }: { id: string; name: string; /** False while a notice of the page asks for the allergies. */ asked?: boolean; /** The tab of the member record the name opens. */ tab: string; children?: ReactNode }) {
  const { can } = useMeta();
  return <span className="pg-who">{can('member.view') ? <Link to={`/o/member/${id}?tab=${tab}`}>{name}</Link> : <b>{name}</b>}<MemberFacts id={id} asked={asked} />{children}</span>;
}

/** The page when a record cannot be read: no access, not there, or a failure that can be tried again. */
export function Unread({ what, back, error, retry }: { what: string; back: { to: string; label: string }; error: unknown; retry: () => void }) {
  const status = error instanceof ApiError ? error.status : 0;
  return (
    <Page cards parts>
      <Head title={what} back={back} />
      {status === 403 ? <Nothing title={`Your role can’t open this ${what.toLowerCase()}`}>{problem(error)} <AskAdmin /></Nothing>
        : isMissing(error) ? <Nothing title={`${what} not found`} action={<Link to={back.to}>Go to {back.label}</Link>} />
          : <Nothing title={`${what} could not be loaded`} action={<Button onClick={retry}>Try again</Button>}>{problem(error, 'Check the connection and try again.')}</Nothing>}
    </Page>
  );
}

/** What must be known about the member's allergies before a medication is given: a line of the page's notice. */
export const allergyNotice = (a: Allergies, memberId: string) => [
  !a.asked && { tone: 'warn' as const, title: a.text, action: <Link to={`/o/member/${memberId}?tab=health&section=allergies`}>Record allergies</Link> },
  Boolean(a.by_hand) && { tone: 'info' as const, title: a.by_hand! },
];

export const stepsOf = (value: unknown) => [...((value as StepLine[] | null) ?? [])].reverse();

/** What was done to a record, newest first; its files; and every change to its fields. Quiet lines that open in place. */
export function Trail({ object, id, label, steps }: { object: string; id: string; label: string; steps: StepLine[] }) {
  const { can } = useMeta(); const [history, setHistory] = useState(false); const last = steps[0];
  return (
    <Panel title="What was done"><Folds>
      <Fold title="Activity" summary={last ? `${last.label} · ${last.by_name} · ${formatDateTime(last.at)}` : 'No activity'}>
        {steps.length ? <ol className="md-activity l-list l-grid l-g12">{steps.map((s) => <li key={`${s.at}${s.label}`}><b>{s.label}</b><span>{s.by_name} · {formatDateTime(s.at)}</span>{s.note && <p>{s.note}</p>}</li>)}</ol> : <p>No activity</p>}
      </Fold>
      {can('document.view') && <Fold title="Files"><RecordFiles object={object} id={id} label={label} /></Fold>}
      <section className="pg-fold"><button type="button" aria-expanded={history} onClick={() => setHistory(!history)}><b>Change history</b><span /><Icon name={history ? 'up' : 'down'} size={12} /></button>{history && <div><RecordHistory object={object} id={id} /></div>}</section>
    </Folds></Panel>
  );
}
