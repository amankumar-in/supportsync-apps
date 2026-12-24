// Who gets an export: it stays in the agency, or somebody outside gets it and every member then has an entry in the disclosure log.
import { Form, Input } from 'antd';
import { Choose } from '../../ui/Choose';

const PURPOSES = [['care_coordination', 'Care coordination'], ['treatment', 'Treatment'], ['payment', 'Payment'], ['operations', 'Health care operations'], ['member_request', 'Member asked'], ['legal', 'Required by law']] as const;
const BASES = [['treatment_payment_operations', 'Treatment, payment, operations'], ['release_of_information', 'Signed release'], ['required_by_law', 'Required by law'], ['member_request', 'Member’s own request']] as const;
const of = (list: ReadonlyArray<readonly [string, string]>) => list.map(([value, label]) => ({ value, label }));

export function SentToFields() {
  const outside = Form.useWatch('where') === 'outside';
  return (
    <>
      <Form.Item name="where" label="Who gets it"><Choose label="Who gets it" options={[{ value: 'agency', label: 'Our agency' }, { value: 'outside', label: 'Somebody outside' }]} /></Form.Item>
      {outside && (
        <>
          <Form.Item name={['sent_to', 'name']} label="Recipient" rules={[{ required: true, whitespace: true, message: 'Recipient is required.' }]}><Input maxLength={200} placeholder="Person or organization" /></Form.Item>
          <Form.Item name={['sent_to', 'purpose']} label="Purpose" rules={[{ required: true, message: 'Purpose is required.' }]}><Choose label="Purpose" options={of(PURPOSES)} /></Form.Item>
          <Form.Item name={['sent_to', 'legal_basis']} label="Legal basis" rules={[{ required: true, message: 'Legal basis is required.' }]}><Choose label="Legal basis" options={of(BASES)} /></Form.Item>
          <Form.Item name={['sent_to', 'basis_detail']} label="Document it rests on" extra="Restricted records are left out. The first download is entered in the disclosure log of each member."><Input maxLength={500} placeholder="Example: Release signed Dec 2, 2026" /></Form.Item>
        </>
      )}
    </>
  );
}
/** What the server takes: nothing when it stays in the agency. */
export const sentTo = (v: Record<string, unknown>) => (v.where === 'outside' ? { sent_to: v.sent_to } : {});
