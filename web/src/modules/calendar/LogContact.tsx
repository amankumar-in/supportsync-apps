// Records one call or message to a member about a recall or a waitlist place, with the earlier tries underneath.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Form, Input, Modal, Select, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { ApiError } from '../../lib/api';
import { act } from '../cards/data';
import { errorText } from './api';

interface Attempt { id: string; contacted_at: string; method: string; outcome: string; note: string | null; staff: string | null }

export function LogContact({ about, name, phone, safe, onClose }: { about: { recall_id: string } | { waitlist_entry_id: string }; name: string; phone?: string | null; /** The number is the member's safe number. */ safe?: boolean; onClose: () => void }) {
  const { picklist, option } = useMeta();
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false); const [asked, setAsked] = useState<string | null>(null);
  const method = Form.useWatch('method', form) as string | undefined;
  const before = useQuery({ queryKey: ['cal', 'contacts', about], queryFn: () => act<{ attempts: Attempt[] }>('list_schedule_contacts', about) });
  const options = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true);
    try {
      await act('log_schedule_contact', { ...about, method: v.method, outcome: v.outcome, ...(v.note?.trim() ? { note: v.note.trim() } : {}), ...(v.consent_exception?.trim() ? { consent_exception: v.consent_exception.trim() } : {}), ...(v.method === 'in_person' ? { place_of_service: v.place_of_service } : {}) });
      void message.success('Contact logged');
      void client.invalidateQueries({ queryKey: ['cal'] }); void client.invalidateQueries({ queryKey: ['records'] });
      onClose();
    } catch (e) {
      const consent = e instanceof ApiError ? e.fields.find((x) => x.path === 'consent_exception') : undefined;
      if (consent) setAsked(consent.message); else void message.error(errorText(e));
    } finally { setBusy(false); }
  };
  return (
    <Modal open title="Log contact" okText="Log contact" okButtonProps={{ loading: busy }} onCancel={onClose} onOk={() => void save()} width={480} destroyOnHidden>
      <Typography.Paragraph>{name}{phone ? <> · {safe && 'Safe number '}<a href={`tel:${phone}`}>{formatPhone(phone)}</a></> : null}</Typography.Paragraph>
      <Form form={form} layout="vertical" initialValues={{ method: 'phone' }}>
        <Form.Item name="method" label="Method" rules={[{ required: true, message: 'Method is required.' }]}><Select options={options('schedule_contact_method')} /></Form.Item>
        {method === 'in_person' && <Form.Item name="place_of_service" label="Place of service" rules={[{ required: true, message: 'Place of service is required.' }]}><Select options={options('place_of_service')} /></Form.Item>}
        <Form.Item name="outcome" label="Outcome" rules={[{ required: true, message: 'Outcome is required.' }]}><Select options={options('schedule_contact_outcome')} placeholder="Select outcome" /></Form.Item>
        <Form.Item name="note" label="Comments"><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
        {asked && <Form.Item name="consent_exception" label="Why it took place" extra={asked} rules={[{ required: true, whitespace: true, message: 'Why it took place is required.' }]}><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>}
      </Form>
      {(before.data?.attempts.length ?? 0) > 0 && (
        <>
          <Typography.Title level={5}>Earlier attempts</Typography.Title>
          <Timeline items={before.data!.attempts.map((a) => ({ key: a.id, content: <><strong>{option('schedule_contact_outcome', a.outcome)?.label ?? a.outcome}</strong> · {option('schedule_contact_method', a.method)?.label ?? a.method}<br /><Typography.Text type="secondary">{formatDateTime(a.contacted_at)}{a.staff ? ` · ${a.staff}` : ''}</Typography.Text>{a.note && <><br />{a.note}</>}</> }))} />
        </>
      )}
    </Modal>
  );
}
