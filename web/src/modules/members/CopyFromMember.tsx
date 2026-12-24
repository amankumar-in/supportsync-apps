// “Copy from member” on a coverage's subscriber (ELIG-002): the member's own name, birth date, sex, phone and address, for when
// the policy is theirs. The relationship stays empty, which means the member is the subscriber.
import { App, Button, type FormInstance } from 'antd';
import { api } from '../../lib/api';

export function CopyFromMember({ form }: { form: FormInstance }) {
  const { message } = App.useApp();
  const copy = async () => {
    const id = form.getFieldValue('member_id') as string | undefined;
    if (!id) { void message.warning('Choose the member first.'); return; }
    const m = await api<Record<string, string | null>>(`/api/o/member/${id}`);
    form.setFieldsValue({
      subscriber_name: [m.first_name, m.last_name].filter(Boolean).join(' '), subscriber_relationship: undefined, subscriber_date_of_birth: m.date_of_birth ?? undefined, subscriber_sex: m.sex_at_birth ?? undefined,
      subscriber_phone: m.phone ?? undefined, subscriber_address: [m.street, m.city, m.state, m.zip].filter(Boolean).join(', ') || undefined,
    });
  };
  return <p><Button onClick={() => void copy()}>Copy from member</Button></p>;
}
