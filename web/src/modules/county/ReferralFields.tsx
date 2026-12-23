// The fields of a county referral, the same in a new referral and while it is verified.
import { Form, Input, InputNumber, Select } from 'antd';
import { useMeta } from '../../lib/meta';
import { FieldInput, LookupInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';

const rule = (label: string) => [{ required: true, message: `${label} is required.` }];
/** The four things a county authorizes. */
export function AuthorizedFields({ services, part }: { services: Array<{ value: string; label: string }>; part?: 'service' | 'people' | 'dates' | 'units' }) {
  const { field } = useMeta(); const day = (k: string) => <FieldInput field={field('county_authorization', k)!} />; const all = !part;
  return (
    <>
      {(all || part === 'service') && <Form.Item name="service" label="Authorized service" rules={rule('Authorized service')}><Select placeholder="Select" showSearch={searchBox(services.length)} options={services} /></Form.Item>}
      {(all || part === 'people') && <Form.Item name="people" label="Authorized people" rules={rule('Authorized people')}><Input maxLength={300} placeholder="As the county wrote it" /></Form.Item>}
      {(all || part === 'dates') && <div className="cy-pair"><Form.Item name="start_date" label="Start date" rules={rule('Start date')}>{day('start_date')}</Form.Item><Form.Item name="end_date" label="End date" rules={[...rule('End date'), ({ getFieldValue }) => ({ validator: (_, v) => (v && getFieldValue('start_date') && v < getFieldValue('start_date') ? Promise.reject(new Error('End date can’t be before Start date.')) : Promise.resolve()) })]}>{day('end_date')}</Form.Item></div>}
      {(all || part === 'units') && <Form.Item name="units" label="Authorized units" rules={rule('Authorized units')}><InputNumber min={0} max={999} className="ss-full" /></Form.Item>}
    </>
  );
}
/** `settled`: the referral is verified, so it stays with its member. */
export function OriginFields({ member, settled }: { member?: string | null; settled?: boolean }) {
  const { field } = useMeta(); const f = (k: string) => <FieldInput field={field('county_authorization', k)!} />;
  return (
    <>
      {!settled && <Form.Item name="member_id" label="Member" extra="Leave this empty when the person is not on file yet."><LookupInput purpose="intake" object="member" initialLabel={member ?? undefined} placeholder="Search members" /></Form.Item>}
      <div className="cy-pair"><Form.Item name="source" label="Received from" rules={rule('Received from')}><Input maxLength={160} placeholder="Department or office" /></Form.Item><Form.Item name="received_at" label="Received" rules={rule('Received')}>{f('received_at')}</Form.Item></div>
      <div className="cy-pair"><Form.Item name="referral_number" label="County referral number" rules={rule('County referral number')}><Input maxLength={60} /></Form.Item><Form.Item name="client_number" label="County client number"><Input maxLength={60} /></Form.Item></div>
      <Form.Item name="worker_name" label="Referring worker"><Input maxLength={120} /></Form.Item>
      <div className="cy-pair"><Form.Item name="worker_phone" label="Worker’s phone">{f('worker_phone')}</Form.Item><Form.Item name="worker_email" label="Worker’s email">{f('worker_email')}</Form.Item></div>
      <Form.Item name="reporting" label="Reporting instructions"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} placeholder="What the county wants to receive, and when" /></Form.Item>
    </>
  );
}
