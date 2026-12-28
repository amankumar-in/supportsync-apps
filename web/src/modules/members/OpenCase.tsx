// A member without a case: the button that opens one here. It asks the three things New member asks for a case; everything else is filled in on the way. Whoever may not open a case is sent to the referrals, where one opens.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Modal } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useRecords, useSaveRecord } from '../../lib/records';
import { isRequired } from '../../lib/required';
import type { RecordRow } from '../../lib/types';
import { FieldInput, UserInput } from '../../platform/FieldInput';
import { Picks } from '../../ui/Cards';
import { Notice } from '../../ui/Page';

interface Values { program_id: string; payer_id?: string | null; care_manager_id?: string | null }

/** The program of a new case: up to four stand as large answers, more are searched. */
export function ProgramPicks({ programs, value, onChange }: { programs: RecordRow[]; value?: string; onChange?: (id: string) => void }) {
  return programs.length <= 4 ? <Picks label="Program" value={value ?? null} onChange={(v) => onChange?.(v)} options={programs.map((p) => ({ value: p.id, label: String(p._name ?? '') }))} />
    : <FieldInput field={{ key: 'program_id', label: 'Program', type: 'lookup', ref: 'program' }} value={value} onChange={(v: unknown) => onChange?.(String(v ?? ''))} />;
}

function CaseWindow({ member, onClose }: { member: RecordRow; onClose: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm<Values>(); const start = useSaveRecord('episode'); const [refused, setRefused] = useState<string | null>(null);
  const programs = useRecords('program', { filters: [{ field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 100 }, can('program.view')).data?.records ?? [];
  const plan = useRecords('coverage', { filters: [{ field: 'member_id', op: 'eq', value: member.id }, { field: 'status', op: 'eq', value: 'active' }], pageSize: 1 }, can('coverage.view'));
  const save = async (v: Values) => {
    setRefused(null);
    try { await start.mutateAsync({ values: { member_id: member.id, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x)) } }); void message.success('Case opened'); void client.invalidateQueries(); onClose(); }
    catch (e) { setRefused(e instanceof Error ? e.message : 'Not saved. Try again.'); }
  };
  return (
    <Modal open title={`Open a case for ${String(member.preferred_name || member.first_name || 'this member')}`} okText="Open case" confirmLoading={start.isPending} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden loading={plan.isLoading}>
      <Notice of={[refused && { tone: 'bad', title: refused }]} />
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={(v) => void save(v)} initialValues={{ program_id: programs.length === 1 ? programs[0]!.id : undefined, payer_id: plan.data?.records[0]?.payer_id, care_manager_id: member.care_manager_id }}>
        <Form.Item name="program_id" label="Program" rules={[{ required: true, message: isRequired('Program') }]}><ProgramPicks programs={programs} /></Form.Item>
        <Form.Item name="payer_id" label="Health plan"><FieldInput field={{ key: 'payer_id', label: 'Health plan', type: 'lookup', ref: 'payer' }} /></Form.Item>
        <Form.Item name="care_manager_id" label="Care manager"><UserInput members /></Form.Item>
      </Form>
    </Modal>
  );
}

export function OpenCase({ member, second }: { member: RecordRow; /** Another step leads the page: this button is not the solid one. */ second?: boolean }) {
  const { can } = useMeta(); const [open, setOpen] = useState(false);
  return (
    <>
      {can('referral.view') && <Link to="/referrals"><Button>Referral inbox</Button></Link>}
      {can('episode.create') && <Button type={second ? 'default' : 'primary'} onClick={() => setOpen(true)}>Open a case</Button>}
      {open && <CaseWindow member={member} onClose={() => setOpen(false)} />}
    </>
  );
}
