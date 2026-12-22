// Small pieces the time screens share.
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { Button, Tag } from 'antd';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { usePick } from '../workforce/people/helpers';
import type { Range } from './types';
import '../../styles/time.css';
import '../../styles/compliance.css';

export function PeriodNav({ period, previous, next, today, onChange }: { period: Range; previous: Range; next: Range; today: string; onChange: (day: string) => void }) {
  return (
    <div className="tm-period">
      <Button icon={<LeftOutlined />} aria-label="Previous pay period" onClick={() => onChange(previous.start)} />
      <strong>{formatDate(period.start)} – {formatDate(period.end)}</strong>
      <Button icon={<RightOutlined />} aria-label="Next pay period" disabled={next.start > today} onClick={() => onChange(next.start)} />
      {(today < period.start || today > period.end) && <Button type="link" size="small" onClick={() => onChange(today)}>Current period</Button>}
    </div>
  );
}
export function StateTag({ list, value }: { list: string; value: string }) {
  const { option } = useMeta(); const pick = usePick();
  return <Tag color={option(list, value)?.color ?? undefined} variant="filled">{pick(list, value)}</Tag>;
}
