import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Col, Collapse, Drawer, Form, Row, Space, Typography } from 'antd';
import { Link } from 'react-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { sectionActionFor } from '../modules/registry';
import { api, ApiError } from '../lib/api';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { agencyToday, youngerThan, zoned } from '../lib/format';
import { useSaveRecord } from '../lib/records';
import { inStage, resultOf } from '../lib/pipeline';
import type { FieldDef, ObjectDef, RecordRow } from '../lib/types';
import { AddressNote } from './AddressNote';
import { FieldInput } from './FieldInput';
import { isRequired } from '../lib/required';

interface Props {
  object: string;
  open: boolean;
  onClose: () => void;
  /** Existing record to edit. Leave out to create. */
  record?: RecordRow | null;
  /** Values filled in for a new record (for example the member when adding from a member's page). */
  defaults?: Record<string, unknown>;
  defaultLabels?: Record<string, string>;
  onSaved?: (record: RecordRow) => void;
  title?: string;
  /** Said above the fields, such as what still has to be checked. */
  notice?: ReactNode;
  /** The field a link asked for: shown and focused when the form opens. */
  focus?: string | null;
}

/** Their numbers and addresses reach a person: one that already stands on another record is said while it is typed. */
const PEOPLE = ['member', 'member_contact', 'contact', 'lead'];
const span = (columns: number | undefined) => ({ xs: 24, md: columns === 1 ? 24 : 12, xl: columns === 1 ? 24 : columns === 4 ? 6 : columns === 3 ? 8 : 12 });

/** Whether a field has to be filled, given the others. */
export const isNeeded = (field: FieldDef, values: Record<string, unknown> | undefined): boolean => Boolean(field.required || field.requiredWhen?.some((w) => { const v = values?.[w.field]; return w.set ? v !== undefined && v !== null && v !== '' : w.in!.includes(v ?? null); }));

export function editableFields(def: ObjectDef, creating: boolean): Map<string, FieldDef> {
  const map = new Map<string, FieldDef>();
  for (const field of def.fields) {
    if (field.type === 'autonumber' || (field.type === 'json' && !field.listOf) || field.readOnly || (field.ownControl && !creating)) continue;
    map.set(field.key, field);
  }
  map.set('owner_id', SYSTEM_FIELDS.owner_id!);
  return map;
}

export function RecordForm({ object, open, onClose, record, defaults, defaultLabels, onSaved, title, notice, focus }: Props) {
  const { object: getObject, meta, option, picklist } = useMeta();
  const def = getObject(object)!;
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const save = useSaveRecord(object);
  const [dirty, setDirty] = useState(false);
  // A new member starts with what the agency requires, and nothing else until asked.
  const [allFields, setAllFields] = useState(false);
  const creating = !record;
  const fields = useMemo(() => editableFields(def, creating), [def, creating]);
  const values = Form.useWatch([], form) as Record<string, unknown> | undefined;

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    const initial: Record<string, unknown> = {};
    if (record) {
      for (const key of fields.keys()) if (!record._masked?.includes(key)) initial[key] = record[key] ?? undefined;
    } else {
      for (const field of fields.values()) {
        if (field.default !== undefined && typeof field.default !== 'string') initial[field.key] = field.default;
        else if (typeof field.default === 'string' && !field.default.startsWith('$')) initial[field.key] = field.default;
        // Defaults that mean "now", "today" or "me" are shown filled in, so nobody types what the form already knows.
        else if (field.default === '$now') initial[field.key] = new Date().toISOString();
        else if (field.default === '$today') initial[field.key] = agencyToday();
        else if (field.default === '$me') initial[field.key] = meta.user.id;
      }
      Object.assign(initial, defaults);
    }
    form.setFieldsValue(initial);
    setDirty(false);
    setAllFields(false);
  }, [open, record, defaults, fields, form, meta.user.id]);

  // A record added from a case opens with what the case already says: its program and health plan. What was typed stays.
  const caseId = !record && typeof defaults?.episode_id === 'string' ? defaults.episode_id : null;
  useEffect(() => {
    const wanted = ['program_id', 'payer_id'].filter((key) => fields.has(key));
    if (!open || !caseId || !wanted.length) return undefined;
    let gone = false;
    void api<Record<string, unknown>>(`/api/o/episode/${caseId}`).then((from) => {
      if (!gone) form.setFieldsValue(Object.fromEntries(wanted.filter((key) => from[key] && !form.getFieldValue(key)).map((key) => [key, from[key]])));
    }).catch(() => undefined); // Only a convenience: the fields stay to be chosen by hand.
    return () => { gone = true; };
  }, [open, caseId, fields, form]);

  useEffect(() => {
    if (!open || !focus) return undefined;
    const t = setTimeout(() => { form.scrollToField(focus, { behavior: 'smooth', block: 'center' }); (form.getFieldInstance(focus) as { focus?: () => void } | undefined)?.focus?.(); }, 350);
    return () => clearTimeout(t);
  }, [open, focus, form]);

  const close = () => {
    if (!dirty) return onClose();
    modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose });
  };

  const submit = async () => {
    let input: Record<string, unknown>;
    try {
      // What the opener set and the form does not show goes along as well.
      input = { ...(record ? {} : defaults), ...(await form.validateFields()) };
    } catch (error) {
      const first = (error as { errorFields?: Array<{ name: Array<string | number> }> }).errorFields?.[0];
      if (first) form.scrollToField(first.name, { behavior: 'smooth', block: 'center' });
      return;
    }
    const payload: Record<string, unknown> = {};
    for (const key of fields.keys()) {
      if (!(key in input)) continue;
      const next = input[key] === undefined ? null : input[key];
      if (record) {
        if (record._masked?.includes(key) && (next === null || next === '')) continue;
        if (JSON.stringify(record[key] ?? null) === JSON.stringify(next)) continue;
      } else if (next === null || next === '') continue;
      payload[key] = next;
    }
    if (record) payload._version = record.updated_at;
    try {
      const saved = await save.mutateAsync({ id: record?.id, values: payload });
      // Billing setup under change control answers with a note that the change waits for a second person's approval.
      const pending = (saved as { _pending?: unknown })._pending;
      if (typeof pending === 'string') message.info(pending, 8);
      else message.success(record ? `${def.label} saved` : `${def.label} created`);
      setDirty(false);
      onSaved?.(saved);
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.fields.length) {
        const known = error.fields.filter((f) => fields.has(f.path));
        form.setFields(known.map((f) => ({ name: f.path, errors: [f.message.replace(/^[^:]+:\s*/, '').replace(/^./, (c) => c.toUpperCase())] })));
        if (known[0]) form.scrollToField(known[0].path, { behavior: 'smooth', block: 'center' });
        if (known.length !== error.fields.length || !known.length) message.error(error.message);
      } else message.error(error instanceof Error ? error.message : 'Could not save.');
    }
  };

  // While adding a person or organization, warn when a matching record already exists.
  const DUP_KEYS = ['first_name', 'last_name', 'name', 'date_of_birth', 'cin', 'phone', 'email', 'npi', 'payer_id'];
  const dupValues = Object.fromEntries(DUP_KEYS.filter((k) => values?.[k]).map((k) => [k, values![k]]));
  const [dupKey, setDupKey] = useState('');
  useEffect(() => { const t = setTimeout(() => setDupKey(JSON.stringify(dupValues)), 600); return () => clearTimeout(t); });
  const dupEnabled = open && creating && ['member', 'lead', 'contact', 'organization', 'payer'].includes(object) && dupKey.length > 2;
  const duplicates = useQuery({ queryKey: ['dup-check', object, dupKey], enabled: dupEnabled, queryFn: () => api<{ askSupervisor?: boolean; candidates: Array<{ id: string; name: string; reasons: string[] }>; hidden: number }>('/api/duplicates/check', { json: { object, values: JSON.parse(dupKey) } }) });

  // The result follows from the stage chosen here, before the server keeps it.
  const stage = def.stageField ? fields.get(def.stageField) : undefined;
  const valueOf = (key: string) => (key === 'result' && stage?.picklist ? resultOf(option(stage.picklist, values?.[stage.key])) : values?.[key] ?? null);
  const visible = (field: FieldDef) => (!field.visibleWhen || field.visibleWhen.in.includes(valueOf(field.visibleWhen.field))) && (!field.underAge || youngerThan(values?.[field.underAge.field], field.underAge.years));
  // A list whose choices go with another answer: it waits for that answer, and a choice that no longer fits is taken out.
  const goesWith = (field: FieldDef): { among?: string[] | null; first?: string } => {
    const parent = field.dependsOn && fields.get(field.dependsOn.field); if (!parent) { const fits = field.picklist ? inStage(picklist(field.picklist)?.options, values?.stage ?? record?.stage) : null; return fits ? { among: fits } : {}; }
    const at = values?.[parent.key]; return at === undefined || at === null || at === '' ? { first: parent.label } : { among: field.dependsOn!.map[String(at)] ?? null };
  };
  /** The day of the record: some values of a list belong to a time. */
  const on = def.dateField ? (values?.[def.dateField] as string | undefined) : undefined; const day = on ? (on.length === 10 ? on : zoned(on).format('YYYY-MM-DD')) : undefined;
  const tidy = (changed: Record<string, unknown>) => {
    for (const field of fields.values()) {
      if (!field.dependsOn || !(field.dependsOn.field in changed)) continue;
      const at = changed[field.dependsOn.field]; const fits = at === undefined || at === null ? [] : field.dependsOn.map[String(at)]; const had = form.getFieldValue(field.key) as string | string[] | undefined; if (!fits || !had) continue;
      const left = Array.isArray(had) ? had.filter((v) => fits.includes(v)) : fits.includes(had) ? had : undefined; if (JSON.stringify(left) !== JSON.stringify(had)) form.setFieldValue(field.key, left);
    }
  };
  const needed = (field: FieldDef) => isNeeded(field, values);
  const quick = creating && (object === 'member' || object === 'referral' || object === 'task') && !allFields;
  const sections = def.sections
    .map((section) => ({ ...section, fields: section.fields.map((key) => fields.get(key)).filter((f): f is FieldDef => Boolean(f) && (!quick || Boolean(f!.quickAdd || (f!.required && !(object !== 'member' && f!.default !== undefined))))) }))
    .filter((section) => section.fields.length);

  const renderSection = (section: (typeof sections)[number]) => (
    <Row gutter={16}>
      {sectionActionFor(object, section.key) && <Col span={24}>{sectionActionFor(object, section.key)!(form)}</Col>}
      {section.fields.filter(visible).map((field) => (
        <Col key={field.key} {...span(field.type === 'textarea' || field.type === 'richtext' ? 1 : section.columns)}>
          <Form.Item
            name={field.key}
            label={field.label}
            tooltip={field.help}
            valuePropName={field.type === 'boolean' ? 'value' : 'value'}
            rules={needed(field) ? [{ required: true, message: isRequired(field.label) }] : undefined}
            extra={record?._masked?.includes(field.key) ? (field.kind || field.display === 'masked' ? 'Not shown here. Blank keeps the current value.' : 'Hidden for your role. Blank keeps the current value.') : PEOPLE.includes(object) && (field.type === 'phone' || field.type === 'email') && values?.[field.key] ? <AddressNote channel={field.type === 'phone' ? 'sms' : 'email'} value={values[field.key]} was={record?.[field.key]} id={record?.id} /> : undefined}
          >
            <FieldInput field={field} {...goesWith(field)} day={day} pipeline={field.key === def.stageField ? (values?.[def.processField ?? ''] as string | undefined) : undefined} initialLabel={record?._labels?.[field.key] ?? defaultLabels?.[field.key]} />
          </Form.Item>
        </Col>
      ))}
    </Row>
  );

  return (
    <Drawer
      title={title ?? (record ? `Edit ${def.label.toLowerCase()}` : `New ${def.label.toLowerCase()}`)}
      open={open}
      onClose={close}
      size="large"
      className="ss-form-drawer"
      destroyOnHidden
      mask={{ closable: !dirty }}
      footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button type="primary" loading={save.isPending} onClick={() => void submit()}>Save</Button></div>}
    >
      {notice}
      {dupEnabled && duplicates.data?.candidates.length ? (
        <Alert
          type="warning" showIcon className="ss-gap-bottom" title={`Possible duplicate: ${duplicates.data.candidates.length === 1 ? '1 matching record' : `${duplicates.data.candidates.length} matching records`}`}
          description={<Space orientation="vertical" size={2}>{duplicates.data.candidates.slice(0, 4).map((c) => <span key={c.id}><Link to={`/o/${object}/${c.id}`} target="_blank">{c.name}</Link> <Typography.Text type="secondary">({c.reasons.join(', ')})</Typography.Text></span>)}</Space>}
        />
      ) : null}
      {dupEnabled && duplicates.data?.askSupervisor ? <Alert type="warning" showIcon className="ss-gap-bottom" title="Ask a supervisor to check for an existing record" /> : null}
      <Form form={form} layout="vertical" onValuesChange={(changed: Record<string, unknown>) => { setDirty(true); tidy(changed); }} scrollToFirstError onFinish={() => void submit()}
        // Enter in a date, time or dropdown field picks the value; it never saves the whole form half-filled.
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).closest('.ant-picker, .ant-select')) e.preventDefault(); }}>
        {sections.length > 1 ? (
          <Collapse
            ghost
            defaultActiveKey={sections.filter((s) => !s.collapsed || !creating).map((s) => s.key)}
            items={sections.map((section) => ({ key: section.key, label: <Typography.Text strong>{section.label}</Typography.Text>, children: renderSection(section), forceRender: true }))}
          />
        ) : sections[0] ? renderSection(sections[0]) : null}
        {quick && <Button type="link" className="ss-form-all" onClick={() => setAllFields(true)}>All fields</Button>}
        <button type="submit" hidden aria-hidden />
      </Form>
    </Drawer>
  );
}
