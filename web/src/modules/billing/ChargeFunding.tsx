// What pays for a service: the health plan, a grant, or both in shares. Precedent: split funding of a service line in CaseWorthy.
import { App, Button, Form, InputNumber, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { listRecords } from '../../lib/records';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { useAlone, useBillingRefresh } from './data';
import { Notice } from '../../ui/Page';
import { useSecondPerson } from './SecondPerson';
import { errorText, FormDialog, ReasonField } from './shared';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { CostCodeField } from '../time/CostCode';
import type { Charge } from './types';

export interface Share { source_id: string; name: string; percent: number; plan: boolean }
interface Source { id: string; name: string; type: string; payer_id: string | null; active: boolean }
const words = (s: Share[]) => s.map((x) => (s.length === 1 ? x.name : `${x.name} ${x.percent}%`)).join(', ');

export function ChargeFunding({ charge, canEdit }: { charge: Charge; canEdit: boolean }) {
  const { message } = App.useApp(); const { meta } = useMeta(); const alone = useAlone(); const nobody = useSecondPerson('service_funding', canEdit && charge.funding_request?.by === meta.user.id && !alone); const refresh = useBillingRefresh(); const [ask, setAsk] = useState<'change' | 'return' | null>(null); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['billing', 'funding-sources'], queryFn: () => listRecords('funding_source', { pageSize: 200 }) as unknown as Promise<{ records: Source[] }>, enabled: ask === 'change' }); const list = (q.data?.records ?? []).filter((s) => s.active !== false && (s.type !== 'medi_cal_plan' || s.payer_id === charge.payer_id));
  const run = async (name: string, input: Record<string, unknown>, done: (r: { applied?: boolean }) => string) => { const r = await act<{ applied?: boolean }>(name, { charge_id: charge.id, ...input }); message.success(done(r)); refresh(); };
  const approve = async () => { setBusy(true); try { await run('decide_service_funding', { approve: true }, () => 'Funding changed'); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const asked = charge.funding_request; const locked = Boolean(charge.voided_at);
  return (
    <div className="bl-stack-tight l-grid l-g8">
      <span className="bl-row">{charge.funding?.length ? words(charge.funding) : 'Health plan'}{canEdit && !locked && !asked && <Button size="small" onClick={() => setAsk('change')}>Change</Button>}</span>
      {asked && <span>{asked.by_name} asks for {words(asked.shares)}. {asked.reason}</span>}
      {asked && canEdit && (asked.by !== meta.user.id || alone) && <span className="bl-row"><Button size="small" onClick={() => setAsk('return')}>Return</Button><Button data-saves size="small" loading={busy} onClick={() => void approve()}>Approve</Button></span>}
      <Notice of={[nobody]} />
      {ask === 'change' && (
        <FormDialog<{ shares: Array<{ source_id: string; percent: number }>; reason: string }> wide title="Change funding source" ok="Save funding" initial={{ shares: charge.funding?.length ? charge.funding.map((s) => ({ source_id: s.source_id, percent: s.percent })) : [{ source_id: undefined as unknown as string, percent: 100 }] }} onClose={() => setAsk(null)} onSave={(v) => run('set_service_funding', { ...v, reason: v.reason.trim() }, (r) => (r.applied ? 'Funding saved' : 'Sent to a second person for approval'))}>
          <Form.List name="shares" rules={[{ validator: async (_, v: Array<{ percent?: number }> = []) => { const total = Math.round(v.reduce((n, s) => n + (Number(s?.percent) || 0), 0) * 100) / 100; if (total !== 100) throw new Error(`The shares add up to ${total}%. They must add up to 100%.`); } }]}>{(fields, { add, remove }, { errors }) => (
            <>
              {fields.map((f) => <div key={f.key} className="bl-share"><Form.Item name={[f.name, 'source_id']} label={f.name === 0 ? 'Funding source' : undefined} rules={[{ required: true, message: 'Funding source is required.' }]}><Select showSearch={searchBox(list.length)} loading={q.isLoading} placeholder="Select" options={list.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>
                <Form.Item name={[f.name, 'percent']} label={f.name === 0 ? 'Share' : undefined} rules={[{ required: true, message: 'Share is required.' }]}><InputNumber min={0.01} max={100} suffix="%" /></Form.Item>{fields.length > 1 && <Button type="text" icon={<Icon name="trash" />} aria-label="Remove source" onClick={() => remove(f.name)} />}</div>)}
              {fields.length < 5 && <Button className="ss-gap-bottom" icon={<Icon name="plus" />} onClick={() => add({})}>Add source</Button>}
              <Form.ErrorList errors={errors} />
            </>
          )}</Form.List>
          <ReasonField />
        </FormDialog>
      )}
      {ask === 'return' && <FormDialog<{ reason: string }> title="Return funding change" ok="Return" onClose={() => setAsk(null)} onSave={(v) => run('decide_service_funding', { approve: false, note: v.reason.trim() }, () => 'Funding change returned')}><ReasonField /></FormDialog>}
    </div>
  );
}

/** The agency's own accounting code. It never goes on a claim. */
export function ChargeCostCode({ charge, canEdit }: { charge: Charge; canEdit: boolean }) {
  const { picklist, option } = useMeta(); const refresh = useBillingRefresh(); const [open, setOpen] = useState(false); const label = charge.cost_code ? option('wf_cost_code', charge.cost_code)?.label ?? 'Unknown code' : 'None';
  return (
    <span className="bl-row">{label}{canEdit && !charge.voided_at && <Button size="small" onClick={() => setOpen(true)}>Change</Button>}
      {open && <FormDialog<{ cost_code?: string }> title="Change cost code" ok="Save cost code" initial={{ cost_code: charge.cost_code ?? undefined }} onClose={() => setOpen(false)} onSave={async (v) => { await act('set_charge_cost_code', { charge_id: charge.id, cost_code: v.cost_code ?? null }); refresh(); }}>
        <CostCodeField codes={(picklist('wf_cost_code')?.options ?? []).map((o) => ({ value: o.value, label: o.label, active: o.active !== false }))} current={charge.cost_code} />
      </FormDialog>}
    </span>
  );
}
