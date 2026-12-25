// An authorization is chosen by what it is for and until when; its number stands small beside it.
import { Select, Typography } from 'antd';
import { useRecords } from '../../lib/records';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';

export function useAuthorizations(memberId: string | null, current: string | null) {
  const { picklist } = useMeta();
  const q = useRecords('authorization', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'end_date', dir: 'desc' }], pageSize: 50 }, Boolean(memberId));
  const statuses = picklist('auth_status');
  const what = (r: RecordRow) => {
    const service = r._labels?.program_id ?? (r.service_code ? `Code ${String(r.service_code)}` : 'Authorization');
    const state = r.status === 'approved' || r.status === 'partial' ? '' : statuses?.options.find((o) => o.value === r.status)?.label ?? '';
    return [r.end_date ? `Until ${formatDate(String(r.end_date))}` : '', state, service].filter(Boolean).join(' · ');
  };
  const rows = q.data?.records ?? [];
  return { rows, what, chosen: rows.find((r) => r.id === current) ?? null };
}

export function AuthorizationSelect({ memberId, value, placeholder, label, onChange }: { memberId: string; value: string | null; placeholder: string; label: string; onChange: (id: string | null) => void }) {
  const { rows, what } = useAuthorizations(memberId, value);
  return (
    <Select
      className="ss-full" allowClear placeholder={placeholder} aria-label={label} value={value ?? undefined} onChange={(id) => onChange(id ?? null)} notFoundContent="No authorizations"
      options={rows.map((r) => ({ value: r.id, label: <span>{what(r)} <Typography.Text type="secondary" className="cal-note">{String(r.number ?? '')}</Typography.Text></span> }))}
    />
  );
}
