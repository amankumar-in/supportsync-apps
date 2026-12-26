// Batch eligibility from the charge queue: check coverage for everyone with unbilled charges (or charges in a period),
// now or on a schedule. Follows the benchmark EHR's batch eligibility and automated batch eligibility (parity M-122, M-123).
import { App, Button, Modal, Select } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { Choose, searchBox } from '../../ui/Choose';
import { billingPost, saveSettings, useAll, useBillingRefresh, useSettings } from './data';
import { count, errorText, FormError } from './shared';
import { DATE_FORMATS } from '../../lib/dates-input';
import { zoned } from '../../lib/format';

export function UnbilledEligibilityDialog({ onClose }: { onClose: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const settings = useSettings();
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] });
  const [scope, setScope] = useState<'all' | 'range'>('all');
  const [range, setRange] = useState<[string, string] | null>(null);
  const [payerId, setPayerId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ members: number; batches: Array<{ id: string; title: string }> } | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const r = await billingPost<{ members: number; batches: Array<{ id: string; title: string }> }>('/eligibility/unbilled', { ...(scope === 'range' && range ? { from: range[0], to: range[1] } : {}), ...(payerId ? { payerId } : {}) });
      setDone(r); refresh();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const schedule = settings.data?.settings.unbilledEligibility ?? 'off';
  const setSchedule = async (value: 'off' | 'daily' | 'weekly') => {
    try { await saveSettings({ unbilledEligibility: value }); void settings.refetch(); message.success('Schedule saved'); }
    catch (e) { message.error(errorText(e)); }
  };
  return (
    <Modal open width={480} title="Check eligibility" onCancel={onClose} destroyOnHidden
      footer={<div className="bl-dialog-foot"><span />{done ? <><Button onClick={onClose}>Close</Button><Link className="ant-btn ant-btn-primary" to="/eligibility" onClick={onClose}>Eligibility</Link></> : <><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={scope === 'range' && !range} onClick={() => void run()}>Check eligibility</Button></>}</div>}>
      {done ? <p>{done.members ? `${count(done.members, 'member')} are being checked. The answers show under Eligibility.` : 'No members to check.'}</p> : (
        <div className="bl-stack l-grid l-g16">
          <Choose label="Members to check" value={scope} onChange={setScope} options={[{ value: 'all', label: 'Everyone with unbilled charges' }, { value: 'range', label: 'Services in a period' }]} />
          {scope === 'range' && <DatePicker.RangePicker format={DATE_FORMATS} aria-label="Service dates" value={range ? [dayjs(range[0]), dayjs(range[1])] : null} onChange={(d) => setRange(d?.[0] && d[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : null)} />}
          <Select allowClear className="ss-full" placeholder="All payers" aria-label="Payer" value={payerId} onChange={setPayerId} showSearch={searchBox(payers.data?.length ?? 0)} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name) }))} />
          {can('setup.agency') && <div><p className="bl-dialog-about">Automatically for everyone with unbilled charges{settings.data?.settings.unbilledEligibilityLastRun ? ` (last run ${zoned(settings.data.settings.unbilledEligibilityLastRun).format('MMM D, YYYY h:mm A')})` : ''}</p><Choose label="Schedule" value={schedule} onChange={(v) => void setSchedule(v)} options={[{ value: 'off', label: 'Never' }, { value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }]} /></div>}
          <FormError>{error}</FormError>
        </div>
      )}
    </Modal>
  );
}
