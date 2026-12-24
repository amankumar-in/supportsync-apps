// Gives a person the access of a colleague, part by part. What the colleague has and the person does not is shown first.
import { useQuery } from '@tanstack/react-query';
import { Checkbox, Form, Skeleton } from 'antd';
import { useEffect } from 'react';
import { useMeta } from '../../../lib/meta';
import { UserInput } from '../../../platform/FieldInput';
import { Notice } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { need } from '../../programs/FormPanel';

interface Part { part: string; label: string; items: string[]; refused: string | null }
interface Compared { from: { name: string; role: string }; to: { name: string; role: string }; parts: Part[] }

function Parts({ userId }: { userId: string }) {
  const form = Form.useFormInstance(); const from = Form.useWatch('from_user_id', form) as string | undefined; const { data, error, isFetching } = useQuery({ queryKey: ['workforce', 'compare-access', from, userId], enabled: Boolean(from), queryFn: () => act<Compared>('compare_staff_access', { from_user_id: from, to_user_id: userId }) });
  const useful = (data?.parts ?? []).filter((p) => p.items.length > 0);
  useEffect(() => { form.setFieldValue('parts', (data?.parts ?? []).filter((p) => p.items.length > 0 && !p.refused).map((p) => p.part)); }, [data, form]);
  if (!from) return null; if (error) return <Notice of={[{ tone: 'bad', title: 'The two could not be compared', why: (error as Error).message }]} />; if (!data || isFetching) return <Skeleton active title={false} />;
  return (
    <>
      {data.from.role !== data.to.role && <Notice of={[{ tone: 'info', title: `The main roles differ: ${data.from.role} and ${data.to.role}`, why: 'The main role is not copied. Change it on the Access tab if it should be the same.' }]} />}
      {useful.length ? <Form.Item name="parts" label="What to copy" rules={[{ required: true, type: 'array', min: 1, message: 'Choose what to copy.' }]}><Checkbox.Group className="rl-checks" options={useful.map((p) => ({ value: p.part, disabled: Boolean(p.refused), label: <><b>{p.label}</b>: {p.items.join(', ')}{p.refused ? `. ${p.refused}.` : ''}</> }))} /></Form.Item> : <p className="rl-note">{data.to.name} already has everything that {data.from.name} has.</p>}
    </>
  );
}

export function CopyAccess({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const { meta } = useMeta();
  return (
    <Ask title="Copy access from a colleague" ok="Copy access" done="Access copied" wide onClose={onClose} run={async (v) => { if (!v.parts?.length) throw new Error('There is nothing to copy.'); await act('copy_staff_access', { from_user_id: v.from_user_id, to_user_id: userId, parts: v.parts }); }}>
      <Form.Item name="from_user_id" label="Copy from" extra={`${name} keeps what they have.`} rules={need('Copy from')}><UserInput only={meta.people.filter((p) => p.id !== userId).map((p) => p.id)} /></Form.Item>
      <Parts userId={userId} />
    </Ask>
  );
}
