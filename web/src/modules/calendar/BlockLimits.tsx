// What a block of working hours is kept for: certain appointment types, programs or health plans. Empty means anyone.
// A booking of another kind in the block is warned about and needs a reason from someone allowed to book over it.
import { FilterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Popover, Select, Typography } from 'antd';
import { api } from '../../lib/api';
import type { RecordRow } from '../../lib/types';
import { useCalContext } from './api';
import type { HoursBlock } from './types';

const useNames = (object: string) => useQuery({
  queryKey: ['records', object, 'names'], staleTime: 300_000,
  queryFn: async () => (await api<{ records: RecordRow[] }>(`/api/o/${object}/query`, { json: { pageSize: 200 } })).records.map((r) => ({ value: String(r.id), label: String(r.short_name ?? r._name ?? r.name ?? '') })),
});

export function BlockLimits({ block, onChange }: { block: HoursBlock; onChange: (patch: Partial<HoursBlock>) => void }) {
  const { boot } = useCalContext();
  const programs = useNames('program');
  const payers = useNames('payer');
  const count = (block.appointment_type_ids?.length ? 1 : 0) + (block.program_ids?.length ? 1 : 0) + (block.payer_ids?.length ? 1 : 0);
  const list = (ids: string[]) => (ids.length ? ids : undefined);
  const field = (label: string, value: string[] | undefined, options: Array<{ value: string; label: string }> | undefined, key: 'appointment_type_ids' | 'program_ids' | 'payer_ids', placeholder: string) => (
    <label className="calk-field">
      <span className="cals-small">{label}</span>
      <Select mode="multiple" allowClear className="calk-select" value={value ?? []} options={options ?? []} placeholder={placeholder} showSearch={{ optionFilterProp: 'label' }} aria-label={label} onChange={(ids: string[]) => onChange({ [key]: list(ids) })} />
    </label>
  );
  return (
    <Popover
      trigger="click" placement="bottomLeft" title="Keep these hours for"
      content={(
        <div className="calk">
          {field('Appointment types', block.appointment_type_ids, (boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name })), 'appointment_type_ids', 'Any type')}
          {field('Programs', block.program_ids, programs.data, 'program_ids', 'Any program')}
          {field('Members of these health plans', block.payer_ids, payers.data, 'payer_ids', 'Any plan')}
          <Typography.Paragraph type="secondary" className="calk-note">Leave all three empty for hours open to anyone. A booking of another kind in these hours shows a warning and needs a reason.</Typography.Paragraph>
        </div>
      )}
    >
      <Button size="small" type={count ? 'default' : 'text'} icon={<FilterOutlined />} aria-label="What these hours are kept for">{count ? `Kept for ${count} ${count === 1 ? 'limit' : 'limits'}` : 'Anyone'}</Button>
    </Popover>
  );
}
