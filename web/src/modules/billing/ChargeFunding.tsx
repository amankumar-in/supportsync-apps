// What pays for a service: the health plan, a grant, or both in shares. Precedent: split funding of a service line in CaseWorthy.
import { Alert, App, Button, Form, Input, InputNumber, Modal, Select, Space, Typography } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { listRecords } from '../../lib/records';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { useBillingRefresh } from './data';
import { errorText } from './shared';
import type { Charge } from './types';

export interface Share { source_id: string; name: string; percent: number; plan: boolean }
interface Source { id: string; name: string; type: string; payer_id: string | null; active: boolean }
const words = (s: Share[]) => s.map((x) => (s.length === 1 ? x.name : `${x.name} ${x.percent}%`)).join(', ');

export function ChargeFunding({ charge, canEdit }: { charge: Charge; canEdit: boolean }) {
  const { message } = App.useApp(); const { meta } = useMeta(); const refresh = useBillingRefresh(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [back, setBack] = useState<string | null>(null); const [form] = Form.useForm<{ shares: Array<{ source_id: string; percent: number }>; reason: string }>();
  const q = useQuery({ queryKey: ['billing', 'funding-sources'], queryFn: () => listRecords('funding_source', { pageSize: 200 }) as unknown as Promise<{ records: Source[] }>, enabled: open }); const list = (q.data?.records ?? []).filter((s) => s.active !== false && (s.type !== 'medi_cal_plan' || s.payer_id === charge.payer_id));
  const run = async (name: string, input: Record<string, unknown>, done: (r: { applied?: boolean }) => string) => { setBusy(true); try { const r = await act<{ applied?: boolean }>(name, { charge_id: charge.id, ...input }); message.success(done(r)); setOpen(false); setBack(null); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const shares = Form.useWatch('shares', form); const total = (shares ?? []).reduce((n, s) => n + (Number(s?.percent) || 0), 0); const asked = charge.funding_request; const locked = Boolean(charge.claim_id) || Boolean(charge.voided_at);
  return (
    <div>
      <Space wrap><span>{charge.funding?.length ? words(charge.funding) : 'Health plan'}</span>{canEdit && !locked && !asked && <Button size="small" onClick={() => { form.setFieldsValue({ shares: charge.funding?.length ? charge.funding.map((s) => ({ source_id: s.source_id, percent: s.percent })) : [{ source_id: undefined as unknown as string, percent: 100 }], reason: '' }); setOpen(true); }}>Change</Button>}</Space>
      {asked && <Alert className="ss-gap-top" type="info" showIcon title={`${asked.by_name} asks to change this to ${words(asked.shares)}`} description={asked.reason} action={canEdit && asked.by !== meta.user.id ? <Space><Button size="small" onClick={() => setBack('')}>Return</Button><Button size="small" type="primary" loading={busy} onClick={() => void run('decide_service_funding', { approve: true }, () => 'Funding changed')}>Approve</Button></Space> : undefined} />}
      <Modal open={open} title="What pays for this service" okText="Save" confirmLoading={busy} okButtonProps={{ disabled: total !== 100 }} onCancel={() => setOpen(false)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void run('set_service_funding', v, (r) => (r.applied ? 'Funding saved' : 'Sent to a second person for approval'))}>
          <Form.List name="shares">{(fields, { add, remove }) => (
            <>
              {fields.map((f) => <div key={f.key} className="bl-share"><Form.Item name={[f.name, 'source_id']} label={f.name === 0 ? 'Funding source' : undefined} rules={[{ required: true, message: 'Funding source is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} loading={q.isLoading} placeholder="Select" options={list.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>
                <Form.Item name={[f.name, 'percent']} label={f.name === 0 ? 'Share' : undefined} rules={[{ required: true, message: 'Share is required.' }]}><InputNumber min={0.01} max={100} suffix="%" /></Form.Item>{fields.length > 1 && <Button type="text" icon={<MinusCircleOutlined />} aria-label="Remove source" onClick={() => remove(f.name)} />}</div>)}
              {fields.length < 5 && <Button size="small" icon={<PlusOutlined />} onClick={() => add({ percent: Math.max(0, 100 - total) || undefined })}>Add source</Button>}
              {total !== 100 && <Typography.Paragraph type="danger" className="ss-gap-top">Shares add up to {total}%. They must add up to 100%.</Typography.Paragraph>}
            </>
          )}</Form.List>
          <Form.Item name="reason" label="Reason" className="ss-gap-top" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
        </Form>
      </Modal>
      <Modal open={back !== null} title="Return funding change" okText="Return" confirmLoading={busy} okButtonProps={{ disabled: !back?.trim() }} onCancel={() => setBack(null)} onOk={() => void run('decide_service_funding', { approve: false, note: back }, () => 'Returned')}><Input.TextArea aria-label="Reason" placeholder="Reason" value={back ?? ''} onChange={(e) => setBack(e.target.value)} autoSize={{ minRows: 2 }} maxLength={500} /></Modal>
    </div>
  );
}
