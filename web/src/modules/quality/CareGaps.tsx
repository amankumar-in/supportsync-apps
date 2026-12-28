// The care gaps of one member, on the Care plan place: checks and treatments that are due and not on file, each with what can be done about it.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { LeftOut } from '../../platform/LeftOut';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { Rows } from '../../ui/Cards';
import { Nothing, Panel } from '../../ui/Page';
import { act } from '../cards/data';
import { Term } from '../help/PlaceHelp';
import type { Close, Facts } from './data';
import { RecordDialog } from './MeasurePage';

type Gap = Facts & { detail: string; on: string | null };
export function CareGaps({ memberId }: { memberId: string }) {
  const { can } = useMeta(); const [closing, setClosing] = useState<{ gap: Gap; way: Close } | null>(null);
  const { data, error, refetch } = useQuery({ queryKey: ['quality', 'gaps', memberId], queryFn: () => act<{ year: number; gaps: Gap[] }>('list_care_gaps', { member_id: memberId }) });
  if (error) return <Panel title={<Term of="gap">Care gaps</Term>}><Nothing title="The care gaps could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>} /></Panel>;
  if (!data) return null;
  return (
    <Panel title={<Term of="gap">Care gaps</Term>} count={data.gaps.length || undefined}>
      {data.gaps.length === 0 && <p className="mb-none">Nothing is due in {data.year}.</p>}
      {data.gaps.length > 0 && <Rows label="Care gaps" items={data.gaps.map((g) => ({
        key: g.key, icon: 'vitals', tone: 'warn', title: g.name, note: g.detail,
        actions: <>
          {can('calendar_event.create') && <Link to={`${memberAddress(memberId, 'visits')}&add=visit`}><Button type="text" size="small">Book a visit</Button></Link>}
          {can('member.edit') && g.closes.length === 1 && <Button data-saves size="small" onClick={() => setClosing({ gap: g, way: g.closes[0]! })}>{g.closes[0]!.label}</Button>}
          {can('member.edit') && g.closes.length > 1 && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: g.closes.map((c) => ({ key: c.kind, label: c.label, onClick: () => setClosing({ gap: g, way: c }) })) }}><Button data-saves size="small">Record</Button></Dropdown>}
        </>,
      }))} />}
      <LeftOut />
      {closing && <RecordDialog measure={closing.gap} line={{ member_id: memberId, on: closing.gap.on }} way={closing.way} onClose={() => setClosing(null)} />}
    </Panel>
  );
}
