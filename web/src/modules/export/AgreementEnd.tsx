// On the Data export page while the agreement with SupportSync is ending: the agency confirms its final export and chooses what happens to its records.
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Form, Input, Radio, Select } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { formatDate, formatDateTime } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { Facts, Section } from '../../ui/Page';
import { Ask } from '../programs/Ask';

interface Ending { last_day: string; can_decide: boolean; exports: Array<{ id: string; requested_name: string | null; finished_at: string }>; export_at: string | null; export_to: string | null; choice: 'return' | 'delete' | null; choice_label: string | null; choice_by: string | null; choice_at: string | null; keep_until: string | null; text: string | null }

export function AgreementEnd() {
  const { data } = useQuery({ queryKey: ['agreement-end'], queryFn: () => act<{ ending: Ending | null }>('show_agreement_end', {}) }); const [ask, setAsk] = useState<'export' | 'choice' | null>(null); const e = data?.ending; if (!e) return null;
  return (
    <Section title={`Last working day in SupportSync: ${formatDate(e.last_day)}`}>
      <Facts items={[
        ['Final export', e.export_at ? `Checked by ${e.export_to}, ${formatDateTime(e.export_at)}` : e.exports.length ? <>{`Finished ${formatDateTime(e.exports[0]!.finished_at)}`} {e.can_decide && <Button data-saves size="small" onClick={() => setAsk('export')}>Confirm final export</Button>}</> : 'Not made yet. Choose all members and all contents.'],
        ['Records afterwards', e.choice ? <>{e.choice_label}{e.keep_until && `, not before the end of ${formatDate(e.keep_until)}`}{e.text && `. ${e.text}`}. {e.choice_by}, {formatDateTime(e.choice_at!)} {e.can_decide && <Button size="small" onClick={() => setAsk('choice')}>Change</Button>}</> : <>Not chosen yet {e.can_decide && <Button size="small" onClick={() => setAsk('choice')}>Choose</Button>}</>],
      ]} />
      {ask === 'export' && <Ask title="Confirm final export" ok="Confirm" done="Final export confirmed" onClose={() => setAsk(null)} initial={{ export_id: e.exports[0]?.id }} run={(v) => act('confirm_final_export', { export_id: v.export_id, checked: true })}>
        <Form.Item name="export_id" label="Export" rules={[{ required: true, message: 'Export is required.' }]}><Select options={e.exports.map((x) => ({ value: x.id, label: [formatDateTime(x.finished_at), x.requested_name].filter(Boolean).join(', ') }))} /></Form.Item>
        <Form.Item name="checked" valuePropName="checked" rules={[{ validator: (_, on) => (on ? Promise.resolve() : Promise.reject(new Error('Open the files first.'))) }]}><Checkbox>I opened the files and our records are complete</Checkbox></Form.Item>
      </Ask>}
      {ask === 'choice' && <Ask title="Records after the last day" ok="Save instruction" done="Instruction saved" onClose={() => setAsk(null)} initial={{ choice: e.choice ?? undefined, keep_until: e.keep_until ?? undefined, text: e.text ?? undefined }} run={(v) => act('instruct_agreement_end', { choice: v.choice, keep_until: v.keep_until ?? null, text: v.text || null })}>
        <Form.Item name="choice" label="Instruction to SupportSync" rules={[{ required: true, message: 'Instruction is required.' }]}><Radio.Group options={[{ value: 'return', label: 'Return all records to us, then delete SupportSync’s copy' }, { value: 'delete', label: 'Delete all records. We need nothing more from SupportSync' }]} /></Form.Item>
        <Form.Item name="keep_until" label="Delete nothing before the end of" extra="Leave empty to have the records deleted once the agency is closed. Records under a legal hold stay until the hold ends."><DateInput /></Form.Item>
        <Form.Item name="text" label="Further instructions"><Input.TextArea rows={2} maxLength={2000} /></Form.Item>
      </Ask>}
    </Section>
  );
}
