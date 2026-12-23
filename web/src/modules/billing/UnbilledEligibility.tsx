// Batch eligibility from the charge queue: check coverage for everyone with unbilled charges (or charges in a period),
// now or on a schedule. Follows the benchmark EHR's batch eligibility and automated batch eligibility (parity M-122, M-123).
import { SafetyOutlined } from '@ant-design/icons';
import { Alert, App, Button, Divider, Modal, Radio, Select, Space, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { billingPost, saveSettings, useAll, useBillingRefresh, useSettings } from './data';
import { count, errorText } from './shared';
import { DATE_FORMATS } from '../../lib/dates-input';
import { zoned } from '../../lib/format';

export function UnbilledEligibilityButton() {
  const { can } = useMeta();
  const [open, setOpen] = useState(false);
  if (!can('eligibility.run')) return null;
  return (
    <>
      <Button icon={<SafetyOutlined />} onClick={() => setOpen(true)}>Check eligibility</Button>
      <UnbilledEligibilityModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function UnbilledEligibilityModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const settings = useSettings(open);
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, open);
  const [scope, setScope] = useState<'all' | 'range'>('all');
  const [range, setRange] = useState<[string, string] | null>(null);
  const [payerId, setPayerId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ members: number; batches: Array<{ id: string; title: string }> } | null>(null);
  const close = () => { setDone(null); setError(null); onClose(); };
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const r = await billingPost<{ members: number; batches: Array<{ id: string; title: string }> }>('/eligibility/unbilled', { ...(scope === 'range' && range ? { from: range[0], to: range[1] } : {}), ...(payerId ? { payerId } : {}) });
      setDone(r); refresh();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const schedule = settings.data?.settings.unbilledEligibility ?? 'off';
  const setSchedule = async (value: 'off' | 'daily' | 'weekly') => {
    try { await saveSettings({ unbilledEligibility: value }); void settings.refetch(); message.success(value === 'off' ? 'Schedule turned off' : `Schedule set to ${value}`); }
    catch (e) { message.error(errorText(e)); }
  };
  return (
    <Modal open={open} title="Check eligibility for unbilled charges" onCancel={close} destroyOnHidden
      footer={done ? <Button type="primary" onClick={close}>Done</Button> : <Space><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={scope === 'range' && !range} onClick={() => void run()}>Run check</Button></Space>}>
      <div className="bl-stack">
        {error && <Alert type="error" showIcon title={error} />}
        {done ? (
          <Alert type="success" showIcon title={`Checking ${count(done.members, 'member')}`} description={<span>{done.batches.map((b) => b.title).join('; ')}. See <Link to="/eligibility" onClick={close}>Eligibility</Link>.</span>} />
        ) : (
          <>
            <Radio.Group value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'range')} options={[{ value: 'all', label: 'All members with unbilled charges' }, { value: 'range', label: 'Date of service range' }]} />
            {scope === 'range' && <DatePicker.RangePicker format={DATE_FORMATS} aria-label="Service dates" value={range ? [dayjs(range[0]), dayjs(range[1])] : null} onChange={(d) => setRange(d?.[0] && d[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : null)} />}
            <Select allowClear className="bl-filter-wide" placeholder="Payer" aria-label="Payer" value={payerId} onChange={setPayerId} showSearch={{ optionFilterProp: 'label' }} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name) }))} />
          </>
        )}
        {can('setup.agency') && (
          <>
            <Divider titlePlacement="start" plain>Schedule</Divider>
            <Space wrap>
              <span>Run for all members with unbilled charges</span>
              <Select value={schedule} onChange={(v) => void setSchedule(v)} aria-label="Schedule" options={[{ value: 'off', label: 'Manual only' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }]} />
            </Space>
            {settings.data?.settings.unbilledEligibilityLastRun && <Typography.Text type="secondary">Last run {zoned(settings.data.settings.unbilledEligibilityLastRun).format('MMM D, YYYY h:mm A')}</Typography.Text>}
          </>
        )}
      </div>
    </Modal>
  );
}
