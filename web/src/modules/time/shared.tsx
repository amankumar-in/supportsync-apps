// Small pieces the time screens share.
import { Button } from 'antd';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { usePick } from '../workforce/people/helpers';
import type { Range } from './types';
import '../../styles/time.css';
import '../../styles/compliance.css';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';
import { Status } from '../../ui/Page';

export function PeriodNav({ period, previous, next, today, onChange }: { period: Range; previous: Range; next: Range; today: string; onChange: (day: string) => void }) {
  return (
    <div className="tm-period">
      <Button icon={<Icon name="left" />} aria-label="Previous pay period" onClick={() => onChange(previous.start)} />
      <strong>{formatDate(period.start)} to {formatDate(period.end)}</strong>
      <Button icon={<Icon name="right" />} aria-label="Next pay period" disabled={next.start > today} onClick={() => onChange(next.start)} />
      {(today < period.start || today > period.end) && <Button type="link" size="small" onClick={() => onChange(today)}>Current period</Button>}
    </div>
  );
}
export function StateTag({ list, value }: { list: string; value: string }) {
  const { option } = useMeta(); const pick = usePick();
  return <Status tone={toneOf(option(list, value)?.color ?? undefined)}>{pick(list, value)}</Status>;
}
