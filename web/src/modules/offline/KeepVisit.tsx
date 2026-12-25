// "Make available offline" on an appointment: which forms to take along, and the first time the name of the device and a password that opens it where there is no connection.
import { Form, Input, Select } from 'antd';
import { useMeta } from '../../lib/meta';
import { allowHere, choosePassword, keepVisit, offlineState, useOffline } from '../../lib/offline';
import { searchBox } from '../../ui/Choose';
import { useClinical, type FormRow } from '../clinical/api';
import { Ask } from '../programs/Ask';

/** What the browser says about itself, in words a person knows. */
export function deviceName(agent = navigator.userAgent): string {
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : 'Browser';
  const on = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /Mac/.test(agent) ? 'Mac' : /CrOS/.test(agent) ? 'Chromebook' : /Linux/.test(agent) ? 'Linux' : null; return on ? `${browser} on ${on}` : browser;
}
// Typed twice: a mistyped one would only show at the visit, where it cannot be reset.
export const NewPassword = () => <>
  <Form.Item name="password" label="Offline password" extra="Opens your visits on this device when there is no connection. It cannot be reset while you are offline." rules={[{ required: true, message: 'Offline password is required.' }]}><Input.Password autoComplete="new-password" maxLength={200} /></Form.Item>
  <Form.Item name="password_again" label="Type it again" dependencies={['password']} rules={[({ getFieldValue }) => ({ validator: (_, v) => (v && v === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error(v ? 'The two passwords don’t match.' : 'Type the password again.'))) })]}><Input.Password autoComplete="new-password" maxLength={200} /></Form.Item>
</>;

export function KeepVisit({ eventId, occurrence, onClose }: { eventId: string; occurrence: string | null; onClose: () => void }) {
  const { can } = useMeta(); const state = useOffline(); const fresh = state.store === 'off'; const mayFill = can('form_response.create'); const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], mayFill ? '/forms?status=published' : null);
  const list = (forms.data?.forms ?? []).filter((f) => f.category !== 'note_template' && !f.wording_pending && !(f.license_confirm_needed && !f.license_confirmed_at));
  return (
    <Ask title="Make available offline" ok="Make available offline" done="Visit available offline for 24 hours" onClose={onClose} initial={{ name: deviceName() }}
      run={async (v) => { if (offlineState().store !== 'open') await allowHere(String(v.name ?? deviceName()), String(v.password ?? '')); else if (!state.password) await choosePassword(String(v.password)); await keepVisit(eventId, occurrence, (v.forms as string[] | undefined) ?? []); }}>
      {mayFill && list.length > 0 && <Form.Item name="forms" label="Forms to take along"><Select mode="multiple" maxCount={10} showSearch={searchBox(list.length)} options={list.map((f) => ({ value: f.id, label: f.name }))} placeholder="None" /></Form.Item>}
      {fresh && <Form.Item name="name" label="Name of this device" rules={[{ required: true, whitespace: true, message: 'Name of this device is required.' }]}><Input maxLength={120} /></Form.Item>}
      {(fresh || !state.password) && <NewPassword />}
    </Ask>
  );
}
