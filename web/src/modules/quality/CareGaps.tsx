// The care gaps of one member, on the Care plan place: checks and treatments that are due and not on file, each with what can be done about it.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown } from 'antd';
import { useState } from 'react';
import { LeftOut } from '../../platform/LeftOut';
import { useMeta } from '../../lib/meta';
import { Tiles } from '../../ui/Cards';
import { Nothing, Panel } from '../../ui/Page';
import { BookHere, visitDraft } from '../calendar/BookHere';
import { act } from '../cards/data';
import { Term } from '../help/PlaceHelp';
import type { Close, Facts } from './data';
import { RecordDialog } from './MeasurePage';

type Gap = Facts & { detail: string; on: string | null };
export function CareGaps({ memberId, beside }: { memberId: string; /** The short card beside the overview. */ beside?: boolean }) {
  const { can } = useMeta(); const [booking, setBooking] = useState(false); const [all, setAll] = useState(false); const [closing, setClosing] = useState<{ gap: Gap; way: Close } | null>(null);
  const { data, error, refetch } = useQuery({ queryKey: ['quality', 'gaps', memberId], queryFn: () => act<{ year: number; gaps: Gap[] }>('list_care_gaps', { member_id: memberId }) });
  if (error) return <Panel title={<Term of="gap">Care gaps</Term>}><Nothing title="The care gaps could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>} /></Panel>;
  // Nothing due is no news: the place says something only when a check or a treatment waits.
  if (!data?.gaps.length) return null;
  if (beside) return (
    <section className="pg-panel mo-fact mo-gaps" aria-label="Care gaps">
      <header><h2>Care gaps</h2><span className="mo-warn">Due by Dec 31</span></header>
      <ul>{(all ? data.gaps : data.gaps.slice(0, 3)).map((g) => <li key={g.key}><span className="mo-words"><b>{g.name.replace(/ and (follow-up|help to quit)$/, '')}</b><small>{g.detail}</small></span>
        {can('member.edit') && g.closes.length === 1 && <Button data-saves aria-label={`${g.closes[0]!.label}: ${g.name}`} onClick={() => setClosing({ gap: g, way: g.closes[0]! })}>Record</Button>}
        {can('member.edit') && g.closes.length > 1 && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: g.closes.map((c) => ({ key: c.kind, label: c.label, onClick: () => setClosing({ gap: g, way: c }) })) }}><Button data-saves aria-label={`Record: ${g.name}`}>Record</Button></Dropdown>}
        {!g.closes.length && can('calendar_event.create') && <Button onClick={() => setBooking(true)}>Book visit</Button>}
      </li>)}</ul>
      {data.gaps.length > 3 && <button type="button" className="mo-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${data.gaps.length}`}</button>}
      <LeftOut />
      {booking && <BookHere draft={visitDraft({ id: memberId })} onDone={() => setBooking(false)} />}
      {closing && <RecordDialog measure={closing.gap} line={{ member_id: memberId, on: closing.gap.on }} way={closing.way} onClose={() => setClosing(null)} />}
    </section>
  );
  return (
    <Panel title={<Term of="gap">Care gaps</Term>} count={data.gaps.length || undefined}>
      <Tiles label="Care gaps" items={data.gaps.map((g) => ({
        key: g.key, title: g.name, note: g.detail,
        actions: <>
          {can('calendar_event.create') && <Button size="small" onClick={() => setBooking(true)}>Book visit</Button>}
          {can('member.edit') && g.closes.length === 1 && <Button data-saves size="small" onClick={() => setClosing({ gap: g, way: g.closes[0]! })}>{g.closes[0]!.label}</Button>}
          {can('member.edit') && g.closes.length > 1 && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: g.closes.map((c) => ({ key: c.kind, label: c.label, onClick: () => setClosing({ gap: g, way: c }) })) }}><Button data-saves size="small">Record</Button></Dropdown>}
        </>,
      }))} />
      <LeftOut />
      {booking && <BookHere draft={visitDraft({ id: memberId })} onDone={() => setBooking(false)} />}
      {closing && <RecordDialog measure={closing.gap} line={{ member_id: memberId, on: closing.gap.on }} way={closing.way} onClose={() => setClosing(null)} />}
    </Panel>
  );
}
