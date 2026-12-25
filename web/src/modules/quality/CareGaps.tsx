// The care gaps of one member, on the Case tab.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Typography } from 'antd';
import { useState } from 'react';
import { LeftOut } from '../../platform/LeftOut';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import '../../styles/quality.css';
import type { Close, Facts } from './data';
import { RecordDialog } from './MeasurePage';

type Gap = Facts & { detail: string; on: string | null };
export function CareGaps({ memberId }: { memberId: string }) {
  const { can } = useMeta(); const [closing, setClosing] = useState<{ gap: Gap; way: Close } | null>(null);
  const { data } = useQuery({ queryKey: ['quality', 'gaps', memberId], queryFn: () => act<{ year: number; gaps: Gap[] }>('list_care_gaps', { member_id: memberId }) });
  if (!data || (!data.gaps.length && can('phi.sensitive'))) return null;
  return (
    <div className="cs-card qm-gaps"><Typography.Title level={5}>Care gaps</Typography.Title>
      {!data.gaps.length && <p>No care gaps found.</p>}<LeftOut />
      <ul>{data.gaps.map((g) => <li key={g.key}><span><strong>{g.name}</strong><small>{g.detail}</small></span>{can('member.edit') && g.closes.length > 0 && <Dropdown trigger={['click']} menu={{ items: g.closes.map((c) => ({ key: c.kind, label: c.label, onClick: () => setClosing({ gap: g, way: c }) })) }}><Button data-saves type="link" size="small">Record</Button></Dropdown>}</li>)}</ul>
      {closing && <RecordDialog measure={closing.gap} line={{ member_id: memberId, on: closing.gap.on }} way={closing.way} onClose={() => setClosing(null)} />}
    </div>
  );
}
