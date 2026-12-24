// Finds a Medicare number from the member's name, date of birth and Social Security number. Precedent: the Medicare ID finder of a clearinghouse (Waystar): what is known
// stands there, one field is typed, and the number that comes back is saved with one click.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Modal } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Typed } from '../../platform/Typed';
import { Facts, Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { useEligibilityRefresh } from './data';
import { errorText } from './shared';

interface Found { check_id: string; found: boolean; mbi?: string; simulated?: boolean; current: string | null; message: string; headline?: string; has_medicare_coverage?: boolean }
/** As it is printed on the card. */
const asPrinted = (mbi: string) => `${mbi.slice(0, 4)}-${mbi.slice(4, 7)}-${mbi.slice(7)}`;

export function FindMedicareNumber({ member, onClose, onAddCoverage }: { member: RecordRow; onClose: () => void; onAddCoverage?: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const refresh = useEligibilityRefresh(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [found, setFound] = useState<Found | null>(null); const [saved, setSaved] = useState(false);
  const work = async (run: () => Promise<void>) => { setBusy(true); setProblem(null); try { await run(); } catch (e) { setProblem(errorText(e, 'The lookup did not finish. Try again.')); } finally { setBusy(false); } };
  const look = (v: { ssn: string }) => work(async () => { const r = await act<Found>('find_medicare_number', { member_id: member.id, ssn: v.ssn }); form.resetFields(); refresh(); if (r.found) setFound(r); else setProblem(r.message); });
  const save = () => work(async () => { await act('use_medicare_number', { check_id: found!.check_id }); void client.invalidateQueries({ queryKey: ['record'] }); refresh(); void message.success('Medicare number saved'); if (found!.has_medicare_coverage || !onAddCoverage) onClose(); else setSaved(true); });
  const same = found?.mbi && String(found.current ?? '').replace(/[\s-]/g, '').toUpperCase() === found.mbi; const maySave = Boolean(found?.found) && !same && !saved && can('member.edit');
  return (
    <Modal open title="Find Medicare number" onCancel={onClose} destroyOnHidden footer={<>
      <Button onClick={onClose}>{found ? 'Close' : 'Cancel'}</Button>
      {!found && <Button type="primary" loading={busy} onClick={() => form.submit()}>Look up number</Button>}{maySave && <Button type="primary" loading={busy} onClick={() => void save()}>Save to member</Button>}{saved && <Button type="primary" onClick={onAddCoverage}>Add Medicare coverage</Button>}
    </>}>
      <Notice of={[problem && { tone: 'bad', title: problem }, saved && { tone: 'info', title: 'The member has no Medicare coverage on file' }, !!found?.simulated && { tone: 'info', title: 'Simulated result. Medicare wasn’t contacted.' }]} />
      <Facts items={[['Name', String(member._name ?? '')], ['Date of birth', formatDate(member.date_of_birth as string | null) || 'Missing'], !!found?.mbi && ['Medicare number', <strong key="n">{asPrinted(found.mbi)}</strong>], !!found?.current && ['Number on file', same ? 'The same' : String(found.current)], !!found?.headline && ['Coverage', found.headline]]} />
      {!found && <Form form={form} layout="vertical" className="ss-gap-top" onFinish={(v: { ssn: string }) => void look(v)}><Form.Item name="ssn" label="Social Security number" extra="Used for this lookup only and not saved. The lookup is recorded in the audit trail." rules={[{ required: true, message: 'Social Security number is required.' }]}><Typed kind="ssn" autoComplete="off" /></Form.Item></Form>}
    </Modal>
  );
}
