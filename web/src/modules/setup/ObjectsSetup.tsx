import { ArrowDownOutlined, ArrowLeftOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Form, Input, Modal, Result, Select, Space, Switch, Table, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { FieldDef, ObjectDef, SectionDef } from '../../lib/types';
import { GROUPS } from '../../shell/nav';

const TYPE_LABEL: Record<string, string> = {
  text: 'Short text', textarea: 'Long text', richtext: 'Long text', number: 'Number', currency: 'Money', percent: 'Percent', date: 'Date', datetime: 'Date and time', time: 'Time', boolean: 'Yes or no',
  picklist: 'Dropdown (one choice)', multipicklist: 'Dropdown (many choices)', tags: 'Tags', lookup: 'Link to another record', user: 'Person on staff', email: 'Email', phone: 'Phone', url: 'Web address', json: 'System data', autonumber: 'Automatic number',
};
const CUSTOM_TYPES = ['text', 'textarea', 'number', 'currency', 'percent', 'date', 'datetime', 'boolean', 'picklist', 'multipicklist', 'email', 'phone', 'url', 'lookup', 'user', 'tags'];

interface Override { label?: string; plural?: string; fieldLabels?: Record<string, string>; fieldHelp?: Record<string, string>; hiddenFields?: string[]; requiredFields?: string[]; sections?: SectionDef[]; listColumns?: string[] }
interface CustomField { id: string; key: string; label: string; type: string; config: Record<string, unknown>; section: string | null; active: boolean }
interface SetupData { base: ObjectDef; override: Override; customFields: CustomField[] }

export function ObjectsSetup() {
  const { meta } = useMeta();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const rows = meta.objects.filter((o) => `${o.label} ${o.plural}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Record types and fields</Typography.Title><Typography.Text type="secondary">Rename things to match your agency’s words, add your own fields, hide what you do not use, and arrange each page.</Typography.Text></div></header>
      <Card>
        <Input.Search allowClear placeholder="Find a record type" className="ss-list-search ss-gap-bottom" onChange={(e) => setSearch(e.target.value)} />
        <Table<ObjectDef> rowKey="key" dataSource={rows} pagination={false} scroll={{ x: 'max-content' }} onRow={(row) => ({ onClick: () => navigate(`/setup/objects/${row.key}`) })} rowClassName={() => 'ss-notice'}
          columns={[
            { title: 'Record type', dataIndex: 'plural', sorter: (a, b) => a.plural.localeCompare(b.plural), render: (v: string, row) => <Link to={`/setup/objects/${row.key}`}>{v}</Link> },
            { title: 'Area', dataIndex: 'group', filters: GROUPS.map((g) => ({ text: g.label, value: g.key })), onFilter: (value, row) => row.group === value, render: (g: string) => GROUPS.find((x) => x.key === g)?.label ?? g },
            { title: 'What it holds', dataIndex: 'description', ellipsis: true },
            { title: 'Fields', render: (_, row) => row.fields.length, align: 'right' },
            { title: 'Your fields', render: (_, row) => row.fields.filter((f) => f.custom).length || '', align: 'right' },
          ]}
        />
      </Card>
    </div>
  );
}

export function ObjectSetup() {
  const { object } = useParams();
  const { meta, refresh } = useMeta();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['setup-object', object], queryFn: () => api<SetupData>(`/api/setup/objects/${object}`) });
  const [override, setOverride] = useState<Override>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fieldOpen, setFieldOpen] = useState(false);
  const [fieldForm] = Form.useForm();
  const fieldType = Form.useWatch('type', fieldForm) as string | undefined;
  useEffect(() => { if (data) { setOverride(data.override); setDirty(false); } }, [data]);

  if (error) return <Result status="404" title="This record type does not exist" extra={<Link to="/setup/objects"><Button type="primary">Back</Button></Link>} />;
  if (isLoading || !data) return <div className="ss-page"><Card loading /></div>;
  const base = data.base;
  const patch = (p: Partial<Override>) => { setOverride({ ...override, ...p }); setDirty(true); };
  const customDefs: FieldDef[] = data.customFields.filter((c) => c.active).map((c) => ({ key: c.key, label: c.label, type: c.type as FieldDef['type'], custom: true, required: Boolean(c.config.required) }));
  const allFields = [...base.fields, ...customDefs];
  const labelOf = (key: string) => override.fieldLabels?.[key] ?? allFields.find((f) => f.key === key)?.label ?? (key === 'owner_id' ? 'Owner' : key);
  const hidden = new Set(override.hiddenFields ?? []);
  const required = new Set(override.requiredFields ?? []);
  const sections: SectionDef[] = override.sections ?? base.sections;
  const placed = new Set(sections.flatMap((s) => s.fields));
  const unplaced = allFields.filter((f) => !placed.has(f.key) && f.type !== 'json').map((f) => f.key);
  const listColumns = override.listColumns ?? base.listColumns;

  const reload = async () => { await client.invalidateQueries({ queryKey: ['setup-object', object] }); await refresh(); };
  const save = async () => {
    setBusy(true);
    try { await api(`/api/setup/objects/${base.key}`, { method: 'PUT', json: override }); await reload(); message.success('Saved. Everyone sees the change the next time a page loads.'); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const resetAll = () => modal.confirm({ title: 'Go back to the standard setup?', content: 'Your names, layout, hidden and required settings for this record type are removed. Fields you added stay.', okText: 'Reset', onOk: async () => { await api(`/api/setup/objects/${base.key}`, { method: 'PUT', json: {} }); await reload(); } });
  const addField = async (values: Record<string, unknown>) => {
    try {
      await api(`/api/setup/objects/${base.key}/fields`, { json: { ...values, options: typeof values.options === 'string' ? values.options.split('\n').map((s) => s.trim()).filter(Boolean) : undefined } });
      setFieldOpen(false); fieldForm.resetFields(); await reload(); message.success('Field added');
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not add the field.'); }
  };
  const setFieldActive = async (field: CustomField, active: boolean) => { await api(`/api/setup/fields/${field.id}`, { method: 'PATCH', json: { active } }); await reload(); };
  const toggleSet = (set: Set<string>, key: string, on: boolean, name: 'hiddenFields' | 'requiredFields') => { const next = new Set(set); if (on) next.add(key); else next.delete(key); patch({ [name]: [...next] }); };
  const setSections = (next: SectionDef[]) => patch({ sections: next });
  const moveSection = (index: number, delta: number) => { const next = [...sections]; const t = index + delta; if (t < 0 || t >= next.length) return; [next[index], next[t]] = [next[t]!, next[index]!]; setSections(next); };
  const moveField = (sIndex: number, key: string, delta: number) => setSections(sections.map((s, i) => { if (i !== sIndex) return s; const f = [...s.fields]; const a = f.indexOf(key); const b = a + delta; if (b < 0 || b >= f.length) return s; [f[a], f[b]] = [f[b]!, f[a]!]; return { ...s, fields: f }; }));
  const placeField = (key: string, target: string | null) => setSections(sections.map((s) => ({ ...s, fields: s.key === target ? [...s.fields.filter((f) => f !== key), key] : s.fields.filter((f) => f !== key) })));

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div className="ss-record-title">
          <Link to="/setup/objects"><Button type="text" icon={<ArrowLeftOutlined />} aria-label="Back to record types" /></Link>
          <div><Typography.Text type="secondary" className="ss-record-kind">Record type</Typography.Text><Typography.Title level={3} className="ss-page-title">{override.plural ?? base.plural}</Typography.Title></div>
        </div>
        <Space><Button onClick={resetAll}>Reset to standard</Button><Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>Save changes</Button></Space>
      </header>
      <Card>
        <Tabs items={[
          { key: 'fields', label: 'Fields', children: (
            <>
              <div className="ss-list-toolbar"><Typography.Text type="secondary">Rename a field by typing over its name. Hidden fields disappear from forms and pages but keep their data.</Typography.Text><span className="ss-toolbar-spacer" /><Button type="primary" icon={<PlusOutlined />} onClick={() => setFieldOpen(true)}>Add field</Button></div>
              <Table<FieldDef> rowKey="key" size="small" pagination={false} dataSource={allFields.filter((f) => f.type !== 'json')} scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'Name shown', width: 280, render: (_, f) => <Input value={labelOf(f.key)} maxLength={80} aria-label={`Name for ${f.label}`} onChange={(e) => patch({ fieldLabels: { ...(override.fieldLabels ?? {}), [f.key]: e.target.value } })} /> },
                  { title: 'Kind', render: (_, f) => <>{TYPE_LABEL[f.type] ?? f.type} {f.custom && <Tag color="blue">Yours</Tag>}{f.sensitive && <Tag color="red">Sensitive</Tag>}</> },
                  { title: 'Required', width: 110, align: 'center', render: (_, f) => (f.readOnly || f.type === 'autonumber' ? <span className="ss-empty">—</span> : <Checkbox aria-label={`${f.label} required`} checked={Boolean(base.fields.find((b) => b.key === f.key)?.required) || Boolean(f.custom && f.required) || required.has(f.key)} disabled={Boolean(base.fields.find((b) => b.key === f.key)?.required)} onChange={(e) => toggleSet(required, f.key, e.target.checked, 'requiredFields')} />) },
                  { title: 'Shown', width: 110, align: 'center', render: (_, f) => <Switch size="small" aria-label={`Show ${f.label}`} checked={!hidden.has(f.key)} disabled={Boolean(base.fields.find((b) => b.key === f.key)?.required) || required.has(f.key)} onChange={(on) => toggleSet(hidden, f.key, !on, 'hiddenFields')} /> },
                  { title: 'Help text', render: (_, f) => <Input value={override.fieldHelp?.[f.key] ?? f.help ?? ''} maxLength={300} placeholder="Shown as a hint next to the field" aria-label={`Help for ${f.label}`} onChange={(e) => patch({ fieldHelp: { ...(override.fieldHelp ?? {}), [f.key]: e.target.value } })} /> },
                ]}
              />
              {data.customFields.some((c) => !c.active) && (
                <>
                  <Typography.Title level={5} className="ss-gap-top">Fields you switched off</Typography.Title>
                  {data.customFields.filter((c) => !c.active).map((c) => <Tag key={c.id} closeIcon={false}>{c.label} <Button type="link" size="small" onClick={() => void setFieldActive(c, true)}>Switch on</Button></Tag>)}
                </>
              )}
              {data.customFields.some((c) => c.active) && <Typography.Paragraph className="ss-gap-top">Switch off a field you added: {data.customFields.filter((c) => c.active).map((c) => <Button key={c.id} size="small" type="link" danger onClick={() => modal.confirm({ title: `Switch off “${c.label}”?`, content: 'It disappears from forms and lists. Its data is kept and it can be switched on again.', okText: 'Switch off', onOk: () => setFieldActive(c, false) })}>{c.label}</Button>)}</Typography.Paragraph>}
            </>
          ) },
          { key: 'layout', label: 'Page layout', children: (
            <>
              <Typography.Paragraph type="secondary">Sections group the fields on the record page and in the form. Move sections and fields, rename sections, and choose how many columns each uses.</Typography.Paragraph>
              {sections.map((section, sIndex) => (
                <div className="ss-layout-section" key={section.key}>
                  <div className="ss-layout-section-head">
                    <Input className="ss-filter-field" value={section.label} maxLength={80} aria-label="Section name" onChange={(e) => setSections(sections.map((s, i) => (i === sIndex ? { ...s, label: e.target.value } : s)))} />
                    <Select value={section.columns ?? 2} aria-label="Columns" onChange={(columns) => setSections(sections.map((s, i) => (i === sIndex ? { ...s, columns } : s)))} options={[1, 2, 3, 4].map((n) => ({ value: n, label: `${n} column${n > 1 ? 's' : ''}` }))} />
                    <Checkbox checked={Boolean(section.collapsed)} onChange={(e) => setSections(sections.map((s, i) => (i === sIndex ? { ...s, collapsed: e.target.checked } : s)))}>Start closed</Checkbox>
                    <span className="ss-toolbar-spacer" />
                    <Space.Compact><Button icon={<ArrowUpOutlined />} disabled={sIndex === 0} aria-label="Move section up" onClick={() => moveSection(sIndex, -1)} /><Button icon={<ArrowDownOutlined />} disabled={sIndex === sections.length - 1} aria-label="Move section down" onClick={() => moveSection(sIndex, 1)} /></Space.Compact>
                    <Button danger icon={<DeleteOutlined />} aria-label="Remove section" disabled={sections.length === 1} onClick={() => setSections(sections.filter((_, i) => i !== sIndex))} />
                  </div>
                  <div className="ss-layout-fields">
                    {section.fields.length === 0 && <Typography.Text type="secondary">No fields in this section.</Typography.Text>}
                    {section.fields.map((key) => (
                      <Tag key={key} className={hidden.has(key) ? 'ss-empty' : undefined}>
                        <Button type="text" size="small" aria-label={`Move ${labelOf(key)} earlier`} onClick={() => moveField(sIndex, key, -1)}>‹</Button>
                        {labelOf(key)}
                        <Button type="text" size="small" aria-label={`Move ${labelOf(key)} later`} onClick={() => moveField(sIndex, key, 1)}>›</Button>
                        <Select size="small" variant="borderless" value={section.key} aria-label={`Section for ${labelOf(key)}`} popupMatchSelectWidth={false} onChange={(target) => placeField(key, target === '__none' ? null : target)} options={[...sections.map((s) => ({ value: s.key, label: `In: ${s.label}` })), { value: '__none', label: 'Take off the page' }]} />
                      </Tag>
                    ))}
                  </div>
                </div>
              ))}
              <Space wrap>
                <Button icon={<PlusOutlined />} onClick={() => setSections([...sections, { key: `s_${Date.now().toString(36)}`, label: 'New section', columns: 2, fields: [] }])}>Add section</Button>
                {unplaced.length > 0 && <Select className="ss-import-match-field" placeholder={`Place a field (${unplaced.length} not on the page)`} value={null} onChange={(key: string) => placeField(key, sections[sections.length - 1]!.key)} options={unplaced.map((k) => ({ value: k, label: labelOf(k) }))} />}
              </Space>
            </>
          ) },
          { key: 'columns', label: 'List columns', children: (
            <>
              <Typography.Paragraph type="secondary">The columns everyone starts with in the list. Each person can still choose their own columns and save views.</Typography.Paragraph>
              <Select mode="multiple" className="ss-full" value={listColumns} onChange={(next) => patch({ listColumns: next })} options={[...allFields.filter((f) => f.type !== 'json').map((f) => ({ value: f.key, label: labelOf(f.key) })), { value: 'owner_id', label: 'Owner' }, { value: 'created_at', label: 'Created' }, { value: 'updated_at', label: 'Last changed' }]} optionFilterProp="label" />
            </>
          ) },
          { key: 'names', label: 'Names', children: (
            <Form layout="vertical" className="ss-inline-form">
              <Form.Item label="One of them is called"><Input value={override.label ?? base.label} maxLength={60} onChange={(e) => patch({ label: e.target.value })} /></Form.Item>
              <Form.Item label="Several are called"><Input value={override.plural ?? base.plural} maxLength={60} onChange={(e) => patch({ plural: e.target.value })} /></Form.Item>
              <Typography.Paragraph type="secondary">For example, call members “Clients” or “Participants”. Menus, buttons and messages follow.</Typography.Paragraph>
            </Form>
          ) },
        ]} />
      </Card>
      <Modal title={`Add a field to ${base.plural.toLowerCase()}`} open={fieldOpen} onCancel={() => setFieldOpen(false)} footer={null} destroyOnHidden>
        <Form form={fieldForm} layout="vertical" onFinish={(v) => void addField(v)} initialValues={{ type: 'text', required: false, sensitive: false }}>
          <Form.Item name="label" label="Field name" rules={[{ required: true, message: 'Give the field a name.' }]}><Input maxLength={80} autoFocus placeholder="For example: Preferred pharmacy" /></Form.Item>
          <Form.Item name="type" label="Kind of answer" rules={[{ required: true }]}><Select options={CUSTOM_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))} /></Form.Item>
          {(fieldType === 'picklist' || fieldType === 'multipicklist') && <Form.Item name="options" label="Choices" extra="One per line. You can change them later under Dropdown lists." rules={[{ required: true, message: 'Add at least one choice.' }]}><Input.TextArea autoSize={{ minRows: 4, maxRows: 10 }} /></Form.Item>}
          {fieldType === 'lookup' && <Form.Item name="ref" label="Links to" rules={[{ required: true, message: 'Choose a record type.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={meta.objects.map((o) => ({ value: o.key, label: o.plural }))} /></Form.Item>}
          <Form.Item name="section" label="Section on the page"><Select allowClear placeholder="Additional information" options={sections.map((s) => ({ value: s.key, label: s.label }))} /></Form.Item>
          <Form.Item name="help" label="Help text"><Input maxLength={300} /></Form.Item>
          <Form.Item name="required" valuePropName="checked" className="ss-tight"><Checkbox>Must be filled in</Checkbox></Form.Item>
          <Form.Item name="sensitive" valuePropName="checked"><Checkbox>Sensitive: only roles allowed to see sensitive information can read it</Checkbox></Form.Item>
          <div className="ss-modal-actions"><Button onClick={() => setFieldOpen(false)}>Cancel</Button><Button type="primary" htmlType="submit">Add field</Button></div>
        </Form>
      </Modal>
    </div>
  );
}
