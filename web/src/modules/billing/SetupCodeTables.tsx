// National code tables, kept by edition. Each release is loaded as its own edition with the date it takes effect; an
// earlier edition is never changed, so an old payment still reads with the wording in force when it was paid.
import { UploadOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Drawer, Form, Input, List, Modal, Table, Tag, Typography, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { formatDate } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { billingPost, useBilling } from './data';
import { Loaded, NothingHere, errorText } from './shared';

interface EditionRow { id: string; edition: string; effective_from: string; source: string | null; license_reference: string | null; row_count: number; loaded_by_name: string | null; loaded_at: string; starts_later: boolean }
interface SetRow { key: string; label: string; about: string; license: string | null; built_in: number; in_force: { edition: string; effective_from: string | null; rows: number } | null; editions: EditionRow[] }
interface Tables { can_load: boolean; sets: SetRow[] }
interface LoadResult { loaded: boolean; rows: number; problems: string[]; added: number; reworded: number; dropped: number; compared_with: string }
interface Found { edition: string | null; as_of: string; count: number; codes: Array<{ code: string; description: string; ended: boolean }> }

export function SetupCodeTables({ readOnly }: { readOnly: boolean }) {
  const query = useBilling<Tables>(['code-sets'], '/code-sets');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [loadKey, setLoadKey] = useState<string | null>(null);
  return (
    <Loaded query={query} rows={8} title="Could not load the code tables">
      {(data) => {
        const open = data.sets.find((s) => s.key === openKey) ?? null;
        const loading = data.sets.find((s) => s.key === loadKey) ?? null;
        return (
          <div className="bl-stack">
            <Alert type="info" showIcon title="Code tables change on a schedule" description="When a national list is updated, load the new release as its own edition with the date it takes effect. Earlier editions stay as they were, so a claim or payment is always read with the codes in force on its own date. Where no edition is loaded, the list built into SupportSync is used." />
            <Card size="small" title="Code tables">
              <Table<SetRow>
                size="small" rowKey="key" dataSource={data.sets} pagination={false} scroll={{ x: 'max-content' }} onRow={(r) => ({ onClick: () => setOpenKey(r.key) })} rowClassName={() => 'bl-row-click'}
                columns={[
                  { title: 'Table', render: (_, r) => <div><div>{r.label}</div><Typography.Text type="secondary" className="bl-hint">{r.about}</Typography.Text></div> },
                  { title: 'In force today', render: (_, r) => (r.in_force ? r.in_force.edition : <Typography.Text type="secondary">Not loaded</Typography.Text>) },
                  { title: 'Since', render: (_, r) => (r.in_force?.effective_from ? formatDate(r.in_force.effective_from) : '') },
                  { title: 'Codes', align: 'right', render: (_, r) => (r.in_force ? r.in_force.rows.toLocaleString() : '') },
                  { title: 'Editions loaded', align: 'right', render: (_, r) => r.editions.length || '' },
                  { title: '', render: (_, r) => (r.editions.some((e) => e.starts_later) ? <Tag variant="filled" color="blue">A later edition is waiting</Tag> : r.license && !r.editions.length ? <Tag variant="filled">Needs a license</Tag> : null) },
                ]}
              />
            </Card>
            <Drawer open={Boolean(open)} onClose={() => setOpenKey(null)} size="large" destroyOnHidden title={open?.label}
              extra={open && data.can_load && !readOnly && <Button type="primary" icon={<UploadOutlined />} onClick={() => setLoadKey(open.key)}>Load a new edition</Button>}>
              {open && <SetDetail set={open} />}
            </Drawer>
            {loading && <LoadEdition set={loading} onClose={() => setLoadKey(null)} />}
          </div>
        );
      }}
    </Loaded>
  );
}

function SetDetail({ set }: { set: SetRow }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [on, setOn] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const search = new URLSearchParams(); if (q) search.set('q', q); if (on) search.set('on', on);
  const found = useBilling<Found>(['code-sets', set.key, q, on ?? ''], `/code-sets/${set.key}/codes${search.size ? `?${search}` : ''}`, { keep: true });
  return (
    <div className="bl-stack">
      {set.license && <Alert type="warning" showIcon title={set.license} />}
      <section aria-label="Editions">
        <Typography.Title level={5}>Editions</Typography.Title>
        {set.editions.length ? (
          <Table<EditionRow> size="small" rowKey="id" dataSource={set.editions} pagination={false} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Edition', render: (_, e) => <>{e.edition} {e.starts_later && <Tag variant="filled" color="blue">Not yet in effect</Tag>}</> },
              { title: 'In effect from', render: (_, e) => formatDate(e.effective_from) },
              { title: 'Codes', align: 'right', render: (_, e) => e.row_count.toLocaleString() },
              { title: 'Source', render: (_, e) => [e.source, e.license_reference ? `License: ${e.license_reference}` : ''].filter(Boolean).join(' · ') },
              { title: 'Loaded', render: (_, e) => `${formatDate(e.loaded_at)}${e.loaded_by_name ? ` by ${e.loaded_by_name}` : ''}` },
            ]} />
        ) : <Typography.Text type="secondary">{set.built_in ? `No edition loaded. The list built into SupportSync (${set.built_in.toLocaleString()} codes) is in use.` : 'No edition loaded yet.'}</Typography.Text>}
      </section>
      <section aria-label="Look up a code">
        <Typography.Title level={5}>Look up a code</Typography.Title>
        <div className="bl-code-find">
          <Input.Search allowClear placeholder="Type a code or a word" aria-label="Search codes" value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => setQ(v.trim())} />
          <label className="bl-code-on">As of <DateInput value={on ?? undefined} onChange={(d) => setOn((d as string | null) ?? null)} /></label>
        </div>
        <Loaded query={found} rows={5}>
          {(f) => (f.codes.length ? (
            <>
              <Typography.Text type="secondary" className="bl-hint">{f.edition ? `${f.edition}, as of ${formatDate(f.as_of)}. ` : ''}{f.count > f.codes.length ? `Showing ${f.codes.length} of ${f.count.toLocaleString()}. Type more to narrow it down.` : `${f.count.toLocaleString()} code${f.count === 1 ? '' : 's'}.`}</Typography.Text>
              <List size="small" dataSource={f.codes} renderItem={(item) => <List.Item><div className="bl-set-code-row"><Tag className="bl-code">{item.code}</Tag><span>{item.description}{item.ended && <Typography.Text type="secondary"> (ended before this date)</Typography.Text>}</span></div></List.Item>} />
            </>
          ) : <NothingHere text={q ? `No code matches “${q}”` : 'No codes are loaded for this date'} />)}
        </Loaded>
      </section>
    </div>
  );
}

function LoadEdition({ set, onClose }: { set: SetRow; onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm();
  const [check, setCheck] = useState<LoadResult | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (preview: boolean) => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true);
    try {
      const result = await billingPost<LoadResult>('/code-sets', { set: set.key, edition: v.edition, effective_from: v.effective_from, source: v.source || null, license_reference: v.license_reference || null, text: v.text, preview });
      if (result.loaded) { void message.success(`${result.rows.toLocaleString()} codes loaded`); await client.invalidateQueries({ queryKey: ['billing'] }); onClose(); } else setCheck(result);
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  const ready = check && !check.problems.length && check.rows > 0;
  return (
    <Modal open onCancel={onClose} width={720} destroyOnHidden title={`Load a new edition: ${set.label}`}
      footer={[<Button key="c" onClick={onClose}>Cancel</Button>, <Button key="p" loading={busy && !ready} onClick={() => void send(true)}>Check the file</Button>, <Button key="l" type="primary" disabled={!ready} loading={busy && Boolean(ready)} onClick={() => void send(false)}>Load this edition</Button>]}>
      <Form form={form} layout="vertical" requiredMark={false} onValuesChange={() => setCheck(null)}>
        {set.license && <Alert type="warning" showIcon className="ss-gap-bottom" title={set.license} />}
        <div className="bl-two">
          <Form.Item name="edition" label="Edition name" rules={[{ required: true, message: 'Name the edition' }]}><Input maxLength={120} placeholder="For example: July 2027 release" /></Form.Item>
          <Form.Item name="effective_from" label="In effect from" rules={[{ required: true, message: 'Enter the date it takes effect' }]}><DateInput /></Form.Item>
        </div>
        <Form.Item name="source" label="Where the file came from"><Input maxLength={300} placeholder="The publisher and the release, for example: X12 external code lists, 1 July 2027" /></Form.Item>
        {set.license && <Form.Item name="license_reference" label="License reference" rules={[{ required: true, message: 'Enter the license reference' }]}><Input maxLength={300} placeholder="The agreement or order number and its date" /></Form.Item>}
        <Form.Item label="The code list" required extra="One code on each line: code, description, and if the list gives them the code’s own start and end dates. Commas or tabs. A heading line is skipped.">
          <Upload accept=".csv,.txt,.tsv" maxCount={1} showUploadList={false} beforeUpload={(file) => { void file.text().then((t) => { form.setFieldsValue({ text: t }); setCheck(null); }); return false; }}><Button icon={<UploadOutlined />}>Choose a file</Button></Upload>
          <Form.Item name="text" noStyle rules={[{ required: true, message: 'Choose a file or paste the list' }]}><Input.TextArea className="bl-code-paste" autoSize={{ minRows: 5, maxRows: 10 }} placeholder={'45,Charge exceeds fee schedule/maximum allowable\n97,The benefit for this service is included in another service'} /></Form.Item>
        </Form.Item>
      </Form>
      {check && (check.problems.length ? (
        <Alert type="error" showIcon title={`${check.problems.length} line${check.problems.length === 1 ? '' : 's'} could not be read. Nothing was loaded.`} description={<ul className="bl-ready-list">{check.problems.slice(0, 12).map((p) => <li key={p}>{p}</li>)}</ul>} />
      ) : (
        <Alert type={check.dropped ? 'warning' : 'success'} showIcon title={`${check.rows.toLocaleString()} code${check.rows === 1 ? '' : 's'} read. Nothing is loaded until you choose Load this edition.`}
          description={`Compared with ${check.compared_with}: ${check.added.toLocaleString()} new, ${check.reworded.toLocaleString()} reworded, ${check.dropped.toLocaleString()} no longer listed.${check.dropped ? ' Load the whole list, not only the changes: from the date this edition takes effect, a code it does not list is no longer accepted on a claim.' : ''}`} />
      ))}
    </Modal>
  );
}
