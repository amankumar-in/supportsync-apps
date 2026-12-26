// Supervision session notes: write, sign (supervisor), acknowledge (staff member), and each person's log with hours counted.
import { useOpened } from '../../../lib/opened';
import { CheckOutlined, DeleteOutlined, EditOutlined, PlusOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Switch, Tag, Typography, type SelectProps } from 'antd';
import { Section, Status } from '../../../ui/Page';
import { DatePicker } from '../../../platform/pickers';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { act } from '../../../lib/act';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, formatTime, agencyToday } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DateInput, LookupInput, PicklistInput, TimeInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useClinical, useRefreshClinical } from '../api';
import { Blank, Facts, Loadable, LoadError, MemberLink, PickTag, StatLine } from '../shared';
import { DataTable } from '../../../platform/DataTable';
import { DATE_FORMATS } from '../../../lib/dates-input';

interface CaseDiscussed { member_id?: string | null; member_name?: string | null; discussed?: string; decided?: string }
interface ActionItem { what?: string; who?: string | null; due?: string | null; done?: boolean }
interface LogView { superviseeId: string; sessions: Array<{ id: string; number: string; session_date: string; duration_minutes: number | null; format: string | null; topics: string[] | null; supervisor_name: string | null; signed_at: string | null; acknowledged_at: string | null; counts_toward_hours: boolean | null }>; signedSessions: number; hoursCounted: number }

const TOGETHER = ['triadic', 'group', 'case_conference'];

function SessionDrawer({ session, creating, supervises, onClose }: { session: RecordRow | null; creating: boolean; supervises: string[]; onClose: () => void }) {
  const { meta, can, personName } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useRefreshClinical();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(creating);
  const asOpened = useOpened(session, editing);
  const open = creating || Boolean(session);
  const signed = Boolean(session?.signed_at);
  const mine = !session || session.supervisor_id === meta.user.id || session.created_by === meta.user.id;
  const canEdit = !signed && mine && can(session ? 'supervision_session.edit' : 'supervision_session.create');
  const format = Form.useWatch('format', form) as string | undefined; const together = !session && TOGETHER.includes(format ?? '');
  const counts = Form.useWatch('counts_toward_hours', form) as boolean | undefined;
  const supervisorId = Form.useWatch('supervisor_id', form) as string | undefined;
  // Said while choosing, because the note can't be signed as counting otherwise. A warning only: the server looks at the day of the session.
  const supervised = { warningOnly: true, validator: async (_: unknown, v: string | string[] | undefined) => { if (!form.getFieldValue('counts_toward_hours') || supervisorId !== meta.user.id) return; const not = [v ?? []].flat().filter((id) => !supervises.includes(id)); if (not.length) throw new Error(`You are not the supervisor of record of ${not.map((id) => personName(id)).join(', ')}. The session can’t count toward hours.`); } };
  const people = meta.people.filter((p) => p.status === 'active' && p.id !== supervisorId).map((p) => ({ value: p.id, label: p.name })); const mineOf = people.filter((p) => supervises.includes(p.value));
  const groups: SelectProps['options'] = mineOf.length ? [{ label: 'My supervisees', options: mineOf }, { label: 'Other staff', options: people.filter((p) => !supervises.includes(p.value)) }] : people;
  const memberLabels: Record<string, string> = Object.fromEntries(((session?.cases_discussed ?? []) as CaseDiscussed[]).filter((c) => c.member_id).map((c) => [c.member_id!, c.member_name ?? 'Member']));

  useEffect(() => {
    if (!open) return;
    setEditing(creating);
  }, [open, creating, session?.id]);
  useEffect(() => {
    if (!open || !editing) return;
    form.resetFields();
    form.setFieldsValue(session
      ? { ...session, start_time: session.start_time ? String(session.start_time).slice(0, 5) : undefined, topics: session.topics ?? [], cases_discussed: session.cases_discussed ?? [], action_items: session.action_items ?? [] }
      : { supervisor_id: meta.user.id, session_date: agencyToday(), format: 'individual', duration_minutes: 60, counts_toward_hours: true, supervisee_id: supervises.length === 1 ? supervises[0] : undefined, topics: [], cases_discussed: [], action_items: [] });
  }, [open, editing, session, form, meta.user.id]);

  const save = async (): Promise<RecordRow | null> => {
    let values: Record<string, unknown>;
    try { values = await form.validateFields(); } catch { return null; }
    // A session with several supervisees is one record for each of them, so each reads and acknowledges their own.
    const { supervisees, ...one } = values as { supervisees?: string[] };
    const body = {
      ...one,
      cases_discussed: ((values.cases_discussed ?? []) as CaseDiscussed[]).filter((c) => c && (c.member_id || c.discussed || c.decided)),
      action_items: ((values.action_items ?? []) as ActionItem[]).filter((a) => a && a.what),
    };
    setSaving(true);
    try {
      const saved = session
        ? await api<RecordRow>(`/api/o/supervision_session/${session.id}`, { method: 'PATCH', json: asOpened(body) })
        : together && supervisees
          // One request for the whole group: all notes are saved or none, so saving again never doubles one.
          ? await (async () => { const { ids } = await act<{ ids: string[] }>('record_group_supervision', { supervisee_ids: supervisees, session: body }); return api<RecordRow>(`/api/o/supervision_session/${ids.at(-1)!}`); })()
          : await api<RecordRow>('/api/o/supervision_session', { json: { ...body, supervisee_id: (values as { supervisee_id?: string }).supervisee_id } });
      message.success(together && (supervisees?.length ?? 0) > 1 ? `${supervisees!.length} sessions saved` : 'Session saved');
      refresh();
      return saved;
    } catch (e) { message.error(errorText(e, 'Could not save the supervision note.')); return null; }
    finally { setSaving(false); }
  };
  const sign = (id: string) => modal.confirm({
    title: 'Sign supervision note?', okText: 'Sign note', content: `Signing as ${meta.user.name}${meta.membership.credentials ? `, ${meta.membership.credentials}` : ''}. The note is locked after signing.`,
    onOk: async () => {
      try { await cPost(`/supervision-sessions/${id}/sign`); message.success('Note signed'); refresh(); onClose(); }
      catch (e) { message.error(errorText(e)); }
    },
  });
  const acknowledge = async (id: string) => {
    try { await cPost(`/supervision-sessions/${id}/acknowledge`); message.success('Acknowledged'); refresh(); onClose(); }
    catch (e) { message.error(errorText(e)); }
  };

  const cases = (session?.cases_discussed ?? []) as CaseDiscussed[];
  const actions = (session?.action_items ?? []) as ActionItem[];
  return (
    <Drawer
      open={open} onClose={onClose} size="large" destroyOnHidden
      title={session ? `Supervision session ${String(session.number ?? '')}` : 'New supervision session'}
      extra={session && !editing && canEdit ? <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>Edit</Button> : undefined}
      footer={
        <div className="cls-drawer-foot">
          {editing ? (
            <>
              <Button onClick={() => (session ? setEditing(false) : onClose())}>Cancel</Button>
              <Button type="primary" loading={saving} onClick={() => void save().then((saved) => { if (saved) { if (session) setEditing(false); onClose(); } })}>Save</Button>
            </>
          ) : session ? (
            <>
              {!signed && session.supervisor_id === meta.user.id && <Button type="primary" icon={<SafetyCertificateOutlined />} onClick={() => sign(session.id)}>Sign note</Button>}
              {signed && !session.acknowledged_at && session.supervisee_id === meta.user.id && <Button type="primary" icon={<CheckOutlined />} onClick={() => void acknowledge(session.id)}>Acknowledge</Button>}
              <Button onClick={onClose}>Close</Button>
            </>
          ) : null}
        </div>
      }
    >
      {session && !editing ? (
        <div className="cl-stack">
          <Facts columns={3} items={[
            { label: 'Supervisor', value: personName(session.supervisor_id) },
            { label: 'Supervisee', value: personName(session.supervisee_id) },
            { label: 'Other attendees', value: session.other_attendees as string },
            { label: 'Date', value: formatDate(session.session_date) },
            { label: 'Start time', value: session.start_time ? formatTime(String(session.start_time).slice(0, 5)) : null },
            { label: 'Duration (minutes)', value: session.duration_minutes as number },
            { label: 'Format', value: <PickTag list="supervision_format" value={session.format} /> },
            { label: 'Counts toward hours', value: session.counts_toward_hours ? 'Yes' : 'No' },
            { label: 'Next session', value: formatDate(session.next_session_on) },
          ]} />
          {Array.isArray(session.topics) && session.topics.length > 0 && <div className="cls-chips">{(session.topics as string[]).map((t) => <Tag key={t} variant="outlined">{t}</Tag>)}</div>}
          <section><Typography.Title level={5} className="cls-sub">Notes</Typography.Title><p className="cl-pre l-any l-pre">{String(session.notes ?? '') || <span className="ss-empty">No notes</span>}</p></section>
          {cases.length > 0 && (
            <section>
              <Typography.Title level={5} className="cls-sub">Cases discussed</Typography.Title>
              <ul className="cls-cases">{cases.map((c, i) => <li key={i}><div>{c.member_id ? <MemberLink id={c.member_id} name={c.member_name} /> : <span className="l-faint">No member</span>}</div>{c.discussed && <div><Typography.Text type="secondary">Discussion: </Typography.Text>{c.discussed}</div>}{c.decided && <div><Typography.Text type="secondary">Decision: </Typography.Text>{c.decided}</div>}</li>)}</ul>
            </section>
          )}
          {session.feedback ? <section><Typography.Title level={5} className="cls-sub">Feedback</Typography.Title><p className="cl-pre l-any l-pre">{String(session.feedback)}</p></section> : null}
          {actions.length > 0 && (
            <section>
              <Typography.Title level={5} className="cls-sub">Action items</Typography.Title>
              <ul className="cls-cases">{actions.map((a, i) => <li key={i}><Checkbox checked={Boolean(a.done)} disabled aria-label={a.done ? 'Done' : 'Not done'} /> {a.what}{a.who ? ` · ${personName(a.who)}` : ''}{a.due ? ` · due ${formatDate(a.due)}` : ''}</li>)}</ul>
            </section>
          )}
          {session.training_needs ? <section><Typography.Title level={5} className="cls-sub">Training needs</Typography.Title><p className="cl-pre l-any l-pre">{String(session.training_needs)}</p></section> : null}
          <Facts columns={2} items={[
            { label: 'Supervisor signature', value: signed ? `${String(session.signer_name ?? '')} · ${formatDateTime(session.signed_at)}` : <Status tone="warn">Not signed</Status> },
            { label: 'Supervisee acknowledgment', value: session.acknowledged_at ? `${String(session.acknowledged_name ?? '')} · ${formatDateTime(session.acknowledged_at)}` : <Status tone="none">{signed ? 'Pending' : 'Not signed'}</Status> },
          ]} />
        </div>
      ) : (
        <Form form={form} layout="vertical" requiredMark="optional" disabled={saving}>
          <div className="cls-form-grid">
            <Form.Item name="supervisor_id" label="Supervisor" rules={[{ required: true, message: 'Supervisor is required.' }]}><UserInput /></Form.Item>
            {together
              ? <Form.Item name="supervisees" label="Supervisees" dependencies={['counts_toward_hours']} rules={[{ required: true, message: 'Supervisees are required.' }, supervised]}><Select mode="multiple" optionFilterProp="label" options={groups} /></Form.Item>
              : <Form.Item name="supervisee_id" label="Supervisee" dependencies={['counts_toward_hours']} rules={[{ required: true, message: 'Supervisee is required.' }, supervised]}><Select showSearch optionFilterProp="label" options={groups} /></Form.Item>}
            <Form.Item name="session_date" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item>
            <Form.Item name="start_time" label="Start time"><TimeInput /></Form.Item>
            <Form.Item name="duration_minutes" label="Duration (minutes)" dependencies={['counts_toward_hours']} rules={[...(counts ? [{ required: true, message: 'Duration is required.' }] : []), { type: 'number' as const, max: 600, message: 'A session can be at most 600 minutes.' }]}><InputNumber min={0} className="ss-full" inputMode="numeric" /></Form.Item>
            <Form.Item name="format" label="Format"><PicklistInput picklist="supervision_format" /></Form.Item>
            <Form.Item name="other_attendees" label="Other attendees" className="cls-form-wide"><Input maxLength={300} /></Form.Item>
            <Form.Item name="topics" label="Topics" className="cls-form-wide"><Select mode="tags" open={false} suffix={null} tokenSeparators={[',']} /></Form.Item>
          </div>
          <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 4, maxRows: 14 }} /></Form.Item>
          <Typography.Title level={5} className="cls-sub">Cases discussed</Typography.Title>
          <Form.List name="cases_discussed">
            {(fields, { add, remove }) => (
              <div className="cls-list">
                {fields.map((field) => (
                  <div key={field.key} className="cls-list-card">
                    <Form.Item name={[field.name, 'member_id']} label="Member"><LookupInput object="member" initialLabel={memberLabels[form.getFieldValue(['cases_discussed', field.name, 'member_id']) as string]} /></Form.Item>
                    <Form.Item name={[field.name, 'discussed']} label="Discussion"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
                    <Form.Item name={[field.name, 'decided']} label="Decision"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                    <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(field.name)}>Remove case</Button>
                  </div>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({})}>Add case</Button>
              </div>
            )}
          </Form.List>
          <Form.Item name="feedback" label="Feedback" className="ss-gap-top"><Input.TextArea autoSize={{ minRows: 2, maxRows: 10 }} /></Form.Item>
          <Typography.Title level={5} className="cls-sub">Action items</Typography.Title>
          <Form.List name="action_items">
            {(fields, { add, remove }) => (
              <div className="cls-list">
                {fields.map((field) => (
                  <div key={field.key} className="cls-list-card cls-action-card">
                    <Form.Item name={[field.name, 'what']} label="Action" className="cls-form-wide" rules={[{ required: true, message: 'Action is required.' }]}><Input /></Form.Item>
                    <Form.Item name={[field.name, 'who']} label="Owner"><UserInput /></Form.Item>
                    <Form.Item name={[field.name, 'due']} label="Due" getValueProps={(v: string | null) => ({ value: v ? dayjs(v) : null })} normalize={(v: dayjs.Dayjs | null) => (v ? v.format('YYYY-MM-DD') : null)}><DatePicker className="ss-full" format={DATE_FORMATS} /></Form.Item>
                    <Form.Item name={[field.name, 'done']} valuePropName="checked" label="Done"><Checkbox aria-label="Done" /></Form.Item>
                    <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove action item" onClick={() => remove(field.name)} />
                  </div>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ done: false })}>Add action item</Button>
              </div>
            )}
          </Form.List>
          <Form.Item name="training_needs" label="Training needs" className="ss-gap-top"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
          <div className="cls-form-grid">
            <Form.Item name="next_session_on" label="Next session"><DateInput /></Form.Item>
            <Form.Item name="counts_toward_hours" required label="Counts toward hours" valuePropName="checked"><Switch /></Form.Item>
          </div>
        </Form>
      )}
    </Drawer>
  );
}

function PersonLog({ userId, onOpen }: { userId: string; onOpen?: (id: string) => void }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const [range, setRange] = useState<[string, string] | null>(null);
  const query = useClinical<LogView>(['supervision-log', userId, range], `/supervision-log/${userId}${range ? `?from=${range[0]}&to=${range[1]}` : ''}`, { keep: true });
  const acknowledge = async (id: string) => {
    try { await cPost(`/supervision-sessions/${id}/acknowledge`); message.success('Acknowledged'); refresh(); }
    catch (e) { message.error(errorText(e)); }
  };
  const columns: ColumnsType<LogView['sessions'][number]> = [
    { title: 'Session', dataIndex: 'number', render: (v: string, s) => (onOpen ? <Button type="link" className="cls-name" onClick={() => onOpen(s.id)}>{v}</Button> : v) },
    { title: 'Date', dataIndex: 'session_date', render: (v: string) => formatDate(v) },
    { title: 'Supervisor', dataIndex: 'supervisor_name' },
    { title: 'Format', dataIndex: 'format', render: (v: string | null) => <PickTag list="supervision_format" value={v} /> },
    { title: 'Duration (minutes)', dataIndex: 'duration_minutes', align: 'right' },
    { title: 'Counts toward hours', dataIndex: 'counts_toward_hours', render: (v: boolean | null) => (v ? 'Yes' : 'No') },
    { title: 'Signed', dataIndex: 'signed_at', render: (v: string | null) => (v ? formatDate(v) : <Status tone="warn">Not signed</Status>) },
    { title: 'Acknowledged', dataIndex: 'acknowledged_at', render: (v: string | null, s) => (v ? formatDate(v) : s.signed_at && userId === meta.user.id ? <Button size="small" onClick={() => void acknowledge(s.id)}>Acknowledge</Button> : <span className="ss-empty">—</span>) },
  ];
  return (
    <div className="cl-stack">
      <div className="cl-toolbar">
        <DatePicker.RangePicker aria-label="Dates" format={DATE_FORMATS} allowClear value={range ? [dayjs(range[0]), dayjs(range[1])] : null} onChange={(v) => setRange(v?.[0] && v[1] ? [v[0].format('YYYY-MM-DD'), v[1].format('YYYY-MM-DD')] : null)} />
      </div>
      <Loadable query={query} rows={3}>
        {(data) => (
          <>
            {data.sessions.length > 0 && <StatLine items={[{ label: data.sessions.length === 1 ? 'session' : 'sessions', value: data.sessions.length }, { label: 'signed', value: data.signedSessions }, { label: 'supervision hours', value: data.hoursCounted }]} />}
            <div className="cl-table"><DataTable opens={onOpen ? { run: (s) => onOpen(s.id) } : null} rowKey="id" size="small" columns={columns} cards={['Date', 'Supervisor']} dataSource={data.sessions} pagination={data.sessions.length > 25 ? { pageSize: 25 } : false} scroll={{ x: 'max-content' }} locale={{ emptyText: <Blank>No supervision sessions</Blank> }} /></div>
          </>
        )}
      </Loadable>
    </div>
  );
}

export function Sessions({ supervises }: { supervises: string[] }) {
  const { can, meta, personName } = useMeta();
  const canList = can('supervision_session.view');
  const supervisor = can('notes.cosign');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const list = useRecords('supervision_session', { sort: [{ field: 'session_date', dir: 'desc' }], page, pageSize: 25, ...(person ? { filters: [{ field: 'supervisee_id', op: 'eq', value: person }] } : {}) }, canList && supervisor);
  const open = list.data?.records.find((r) => r.id === openId) ?? null;

  if (!canList || !supervisor) {
    // Staff see the supervision they received.
    return (
      <div className="cl-stack">
        <PersonLog userId={meta.user.id} />
      </div>
    );
  }
  const columns: ColumnsType<RecordRow> = [
    { title: 'Session', dataIndex: 'number', render: (v: string, r) => <Button type="link" className="cls-name" onClick={() => setOpenId(r.id)}>{v}</Button> },
    { title: 'Date', dataIndex: 'session_date', render: (v: string) => formatDate(v) },
    { title: 'Supervisor', dataIndex: 'supervisor_id', render: (v: string) => personName(v) },
    { title: 'Supervisee', dataIndex: 'supervisee_id', render: (v: string) => personName(v) },
    { title: 'Format', dataIndex: 'format', render: (v: string) => <PickTag list="supervision_format" value={v} /> },
    { title: 'Duration (minutes)', dataIndex: 'duration_minutes', align: 'right' },
    { title: 'Status', key: 'status', render: (_, r) => (r.acknowledged_at ? <Status tone="good">Acknowledged</Status> : r.signed_at ? <Status tone="info">Signed</Status> : <Status tone="warn">Draft</Status>) },
  ];
  return (
    <div className="cl-stack">
      <div className="cl-toolbar">
        <div className="cls-person"><UserInput value={person ?? undefined} onChange={(v) => { setPerson((v as string) ?? null); setPage(1); }} /></div>
        <span className="ss-toolbar-spacer" />
        {can('supervision_session.create') && supervisor && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New session</Button>}
      </div>
      {person && (supervisor || person === meta.user.id) && <Section title={`Log of ${personName(person)}`}><PersonLog userId={person} onOpen={setOpenId} /></Section>}
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : (
        <div className="cl-table">
          <DataTable<RecordRow> opens={{ run: (r) => setOpenId(r.id) }} cards={['Date', 'Supervisee']}
            rowKey="id" size="middle" loading={list.isLoading} columns={columns} dataSource={list.data?.records ?? []} scroll={{ x: 'max-content' }}
            pagination={(list.data?.total ?? 0) > 25 ? { current: page, pageSize: 25, total: list.data?.total, onChange: setPage, showSizeChanger: false } : false}
            locale={{ emptyText: <Blank>No supervision sessions</Blank> }}
          />
        </div>
      )}
      <SessionDrawer session={open} creating={creating} supervises={supervises} onClose={() => { setOpenId(null); setCreating(false); }} />
    </div>
  );
}
