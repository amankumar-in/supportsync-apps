// Buttons the generic record page needs for a corrective action plan and a rate.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { Detail } from './types';

export function PlanActions({ record }: { record: RecordRow }) {
  const { message } = App.useApp(); const [dialog, setDialog] = useState<Dialog | null>(null);
  const q = useQuery({ queryKey: ['foster', 'case', 'foster_plan', record.id], queryFn: () => api<Detail>(`/api/foster/case/foster_plan/${record.id}`) });
  return <>{(q.data?.steps ?? []).map((s) => <Button key={s.key} type={s.primary ? 'primary' : 'default'} onClick={() => setDialog({ ...s, run: async (v) => { await api(`/api/foster/case/foster_plan/${record.id}/${s.key}`, { json: v }); void message.success(`${s.label}: saved`); } })}>{s.label}</Button>)}{dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}</>;
}
export function RateActions({ record }: { record: RecordRow }) {
  const { can, meta } = useMeta(); const { modal, message } = App.useApp(); if (record.confirmed_on || !can('foster.pay')) return null;
  // The amounts are checked by somebody else than the person who entered them.
  if ((record.amounts_by ?? record.created_by) === meta.user.id) return <Typography.Text type="secondary">Another person confirms this rate</Typography.Text>;
  return <Button data-saves onClick={() => modal.confirm({ title: 'Confirm this rate?', content: <>Confirm that the amounts match “{String(record.source)}”.{Number(record.family_amount) > Number(record.county_amount) && <Alert type="warning" showIcon className="ss-gap-top" title={`The family receives ${formatMoney(Number(record.family_amount) - Number(record.county_amount))} more than the county pays.`} description={record.family_more_reason ? String(record.family_more_reason) : 'No reason is on file.'} />}</>, okText: 'Confirm', onOk: () => api(`/api/foster/rates/${record.id}/confirm`, { json: {} }).then(() => void message.success('Rate confirmed'), (e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Could not save. Please try again.')) })}>Confirm rate</Button>;
}
