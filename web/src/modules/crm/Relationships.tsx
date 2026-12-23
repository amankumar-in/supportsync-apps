// Who a person or organization is tied to: a second employer, a guardian, a discharge planner. Both records show the same link in their own words.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Section } from '../../ui/Page';

interface Tie { id: string; role: string; label: string; object: string; record_id: string; name: string; starts_on: string | null; ends_on: string | null; note: string | null; ended: boolean }
interface Values { word: string; kind: string; other: string; starts_on?: string | null; ends_on?: string | null; note?: string }

/** A role is worded from this record: "Works at" on a person, "Staff" on the organization. */
function useWords() {
  const { picklist } = useMeta();
  return (picklist('crm_relationship_role')?.options ?? []).filter((o) => o.active !== false).flatMap((o) => (!o.reverse || o.reverse === o.label
    ? [{ value: `to:${o.value}`, label: o.label, role: o.value, here: 'to' as const }]
    : [{ value: `to:${o.value}`, label: o.label, role: o.value, here: 'to' as const }, { value: `from:${o.value}`, label: o.reverse, role: o.value, here: 'from' as const }]))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function TieDialog({ object, id, tie, onClose }: { object: string; id: string; tie: Tie | null; onClose: () => void }) {
  const [form] = Form.useForm<Values>(); const words = useWords(); const client = useQueryClient(); const { message } = App.useApp(); const { can } = useMeta(); const [busy, setBusy] = useState(false);
  const kind = (Form.useWatch('kind', form) as string | undefined) ?? 'contact';
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try {
      const word = words.find((w) => w.value === v.word)!; const me = { object, id }; const other = { object: v.kind, id: v.other }; const [from, to] = word.here === 'from' ? [me, other] : [other, me];
      await act('save_relationship', { ...(tie ? { id: tie.id } : {}), object: from.object, record_id: from.id, other_object: to.object, other_id: to.id, role: word.role, starts_on: v.starts_on ?? null, ends_on: v.ends_on ?? null, note: v.note?.trim() || null });
      message.success('Relationship saved'); void client.invalidateQueries({ queryKey: ['relationships'] }); onClose();
    } catch (e) {
      const fields = e instanceof ApiError ? e.fields : []; const at: Record<string, keyof Values> = { role: 'word', other_id: 'other', starts_on: 'starts_on', ends_on: 'ends_on' };
      const known = fields.filter((f) => at[f.path]); if (known.length) form.setFields(known.map((f) => ({ name: at[f.path]!, errors: [f.message] }))); else message.error(e instanceof Error ? e.message : 'The relationship could not be saved.');
    } finally { setBusy(false); }
  };
  const kinds = [{ value: 'contact', label: 'Contact' }, { value: 'organization', label: 'Organization' }, { value: 'lead', label: 'Lead' }].filter((k) => can(`${k.value}.view`));
  return (
    <Modal open width={480} title={tie ? 'Edit relationship' : 'Add relationship'} onCancel={onClose} okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={tie ? { word: words.find((w) => w.role === tie.role && w.label === tie.label)?.value ?? words.find((w) => w.role === tie.role)?.value, kind: tie.object, other: tie.record_id, starts_on: tie.starts_on, ends_on: tie.ends_on, note: tie.note ?? '' } : { kind: 'contact' }}>
        <Form.Item name="word" label="Relationship" rules={[{ required: true, message: 'Relationship is required.' }]}><Select placeholder="Select" disabled={Boolean(tie)} showSearch={searchBox(words.length)} options={words.map(({ value, label }) => ({ value, label }))} /></Form.Item>
        {!tie && <Form.Item name="kind" label="With"><Choose label="With" options={kinds} onChange={() => form.setFieldValue('other', undefined)} /></Form.Item>}
        <Form.Item name="other" label={kinds.find((k) => k.value === kind)?.label ?? 'Record'} rules={[{ required: true, message: 'Choose a record.' }]}><LookupInput key={kind} object={kind} disabled={Boolean(tie)} initialLabel={tie?.name} filters={kind === object ? [{ field: 'id', op: 'ne', value: id }] : undefined} /></Form.Item>
        <div className="crm-two">
          <Form.Item name="starts_on" label="Start date"><DateInput /></Form.Item>
          <Form.Item name="ends_on" label="End date"><DateInput /></Form.Item>
        </div>
        <Form.Item name="note" label="Note"><Input maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function Relationships({ object, id }: { object: string; id: string }) {
  const { can } = useMeta(); const client = useQueryClient(); const { message, modal } = App.useApp(); const [edit, setEdit] = useState<Tie | 'new' | null>(null);
  const q = useQuery({ queryKey: ['relationships', object, id], queryFn: () => act<{ relationships: Tie[] }>('list_relationships', { object, record_id: id }) });
  const may = can(`${object}.edit`) && can('contact.edit'); const rows = q.data?.relationships ?? [];
  const remove = (tie: Tie) => modal.confirm({
    title: 'Remove this relationship?', content: `${tie.label}: ${tie.name}`, okText: 'Remove', okButtonProps: { danger: true },
    onOk: async () => { try { await act('remove_relationship', { id: tie.id }); void client.invalidateQueries({ queryKey: ['relationships'] }); message.success('Relationship removed'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not remove the relationship.'); } },
  });
  const add = may && <Button size="small" icon={<Icon name="plus" />} onClick={() => setEdit('new')}>Add relationship</Button>;
  return (
    <Section title="Relationships" count={rows.length || undefined} extra={rows.length > 0 && add} className="crm-tab">
      {q.isLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : q.error ? <Nothing title="Relationships could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : !rows.length ? <Nothing title="No relationships" action={add} /> : (
        <DataTable<Tie>
          rowKey="id" size="small" pagination={false} dataSource={rows} opens={{ to: (r) => recordPath(r.object, r.record_id) }} cards={['Relationship']}
          columns={[
            { title: 'Name', dataIndex: 'name', render: (v: string) => <b>{v}</b> },
            { title: 'Relationship', dataIndex: 'label' },
            { title: 'Dates', key: 'dates', render: (_, r) => (r.starts_on || r.ends_on ? [r.starts_on ? formatDate(r.starts_on) : '', r.ends_on ? formatDate(r.ends_on) : 'now'].filter(Boolean).join(' to ') : '') },
            { title: 'Note', dataIndex: 'note', render: (v: string | null) => v ?? '' },
            ...(may ? [{ title: '', key: 'menu', align: 'right' as const, render: (_: unknown, r: Tie) => <Dropdown trigger={['click']} menu={{ items: [{ key: 'edit', label: 'Edit', onClick: () => setEdit(r) }, { key: 'remove', label: 'Remove', danger: true, onClick: () => remove(r) }] }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`Actions for ${r.name}`} /></Dropdown> }] : []),
          ]}
        />
      )}
      {edit && <TieDialog object={object} id={id} tie={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Section>
  );
}
