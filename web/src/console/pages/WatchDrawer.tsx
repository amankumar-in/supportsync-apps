// A public page that somebody looks at from time to time, for a changed rule or for an opening in another state. Precedent: Vanta's recurring tasks.
import { Button, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { STATE_NAMES } from '../../lib/us-states';
import { searchBox } from '../../ui/Choose';
import { Problem } from '../bits';
import { useSave } from '../useSave';

export interface Watch { id: string; publisher: string; title: string; link: string; usState: string | null; ownerId: string | null; owner: string | null; every: number; lastOn: string | null; lastBy: string | null; lastResult: 'nothing' | 'change' | null; due: string; late: boolean }
const ROOT = '/api/console/rule-changes'; const STATES = Object.entries(STATE_NAMES).map(([value, label]) => ({ value, label }));

/** `opening`: the page is watched for openings in other states, not for rules. */
export function WatchDrawer({ source, people, opening, onClose }: { source: Watch | null; people: Array<{ value: string; label: string }>; opening?: boolean; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
  return (
    <Drawer open size={640} className="ss-form-drawer" title={source?.title ?? (opening ? 'Add a page' : 'Add a source')} onClose={onClose} extra={source && <Button data-saves danger type="text" disabled={busy} onClick={async () => { if (await save(`${ROOT}/sources/${source.id}`, 'DELETE', undefined, opening ? 'Page removed' : 'Source removed')) onClose(); }}>Stop watching</Button>} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button data-saves type="primary" loading={busy} onClick={() => form.submit()}>{opening ? 'Save page' : 'Save source'}</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={source ? { publisher: source.publisher, title: source.title, link: source.link, owner_id: source.ownerId, every_days: source.every, us_state: source.usState } : { every_days: 30 }} onFinish={async (v) => { if (await save(source ? `${ROOT}/sources/${source.id}` : `${ROOT}/sources`, source ? 'PUT' : 'POST', opening ? { ...v, purpose: 'opportunity', us_state: v.us_state ?? null } : v, opening ? 'Page saved' : 'Source saved')) onClose(); }}>
        <Form.Item name="title" label="Title" rules={need('Title')}><Input maxLength={200} /></Form.Item><Form.Item name="publisher" label="Publisher" rules={need('Publisher')}><Input maxLength={120} /></Form.Item>
        <Form.Item name="link" label="Link" rules={[...need('Link'), { type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item>
        <Form.Item name="owner_id" label="Who looks"><Select allowClear showSearch={searchBox(people.length)} options={people} placeholder="Select" /></Form.Item><Form.Item name="every_days" label="Look every, in days" rules={[{ required: true, message: 'Look every is required.' }]}><InputNumber min={1} max={365} precision={0} /></Form.Item>
        {opening && <Form.Item name="us_state" label="State"><Select allowClear showSearch={searchBox(STATES.length)} options={STATES} placeholder="All states" /></Form.Item>}
      </Form>
    </Drawer>
  );
}
