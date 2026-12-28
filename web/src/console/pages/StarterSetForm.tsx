// Making or changing an own starter set: its packs in layers, and for which agencies it is suggested. Precedent: Intune's policy sets.
import { Button, Drawer, Form, Input, Select, Space } from 'antd';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Problem } from '../bits';
import { useSave } from '../useSave';

export interface Choices { packs: Array<{ key: string; name: string }>; layers: Option[]; kinds: Option[]; programs: Option[]; plans: Option[]; counties: Option[] } interface Option { value: string; label: string }
export interface SetValues { name: string; why: string; layers: Array<{ layer: string; pack: string }>; kinds: string[]; programs: string[]; plans: string[]; counties: string[] }
export function SetForm({ of, start, setKey, rev, onClose }: { of: Choices; start?: Partial<SetValues>; /** Left out for a new set. */ setKey?: string; rev?: number; onClose: (key?: string) => void }) {
  const [form] = Form.useForm<SetValues>(); const { save, busy, problem } = useSave(); const submit = async (v: SetValues) => { const r = await save<{ key: string }>(`/api/console/starter-sets${setKey ? `/${setKey}` : ''}`, setKey ? 'PUT' : 'POST', { ...v, rev: rev ?? null }, 'Starter set saved'); if (r) onClose(r.key); };
  const many = (name: 'kinds' | 'programs' | 'plans' | 'counties', label: string) => <Form.Item name={name} label={label}><Select mode="multiple" allowClear options={of[name]} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>;
  return <Drawer open size={640} title={setKey ? 'Change starter set' : 'New starter set'} onClose={() => onClose()} footer={<Space wrap><Button onClick={() => onClose()}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></Space>}><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ layers: [{ layer: 'standard' }], kinds: [], programs: [], plans: [], counties: [], ...start }} onFinish={(v) => void submit(v)}>
      <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item><Form.Item name="why" label="When to use it" rules={[{ required: true, whitespace: true, message: 'When to use it is required.' }]}><Input maxLength={300} /></Form.Item>
      <Form.Item label="Packs" required extra="Where two packs hold the same item, the later layer counts."><Form.List name="layers" rules={[{ validator: (_, v: unknown[]) => (v?.length ? Promise.resolve() : Promise.reject(new Error('Choose at least one pack.'))) }]}>{(rows, { add, remove }, { errors }) => <div className="pc-values">{rows.map((r, n) => <div key={r.key} className="pc-value"><Form.Item name={[r.name, 'layer']} rules={[{ required: true, message: 'Layer is required.' }]}><Select aria-label={`Layer ${n + 1}`} options={of.layers} /></Form.Item><Form.Item name={[r.name, 'pack']} rules={[{ required: true, message: 'Pack is required.' }]}><Select aria-label={`Pack ${n + 1}`} options={of.packs.map((p) => ({ value: p.key, label: p.name }))} showSearch={searchBox(of.packs.length)} /></Form.Item><Button type="text" aria-label={`Remove pack ${n + 1}`} icon={<Icon name="close" />} onClick={() => remove(r.name)} /></div>)}<Form.ErrorList errors={errors} /><Button icon={<Icon name="plus" />} onClick={() => add({ layer: 'program' })}>Add pack</Button></div>}</Form.List></Form.Item>
      {many('kinds', 'Suggested for these kinds of agency')}{many('programs', 'Suggested for these programs')}{many('plans', 'Suggested for these health plans')}{many('counties', 'Suggested for these counties')}
    </Form></Drawer>;
}
