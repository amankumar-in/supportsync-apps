// The member's medicines, written down while the bottles are on the table. Every line is the one on the health record, so nothing is typed twice: what was there
// before is said to be right, changed or stopped, and what is new is added. Precedent: the medication entry of Epic and athenaOne, name and directions first.
import { App, AutoComplete, Button, Input, Radio, Select, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { agencyToday, zoned } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords, useSaveRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DrugName } from '../../../platform/DrugName';
import { errorText } from '../api';

const OFTEN = ['Once a day', 'Twice a day', '3 times a day', 'At bedtime', 'Only when needed', 'Once a week'].map((value) => ({ value }));
const NEW = { name: '', dose: '', frequency: '', route: undefined as string | undefined, prescriber: '' };
/** Tells the page that something is typed here and not kept yet, so that nobody walks on without it. */
type Typing = (key: string, on: boolean) => void;
function useTyping(key: string, on: boolean, typing: Typing) { useEffect(() => { typing(key, on); return () => typing(key, false); }, [key, on, typing]); }
function useKeep() {
  const save = useSaveRecord('medication'); const { message } = App.useApp();
  return { busy: save.isPending, keep: async (values: Record<string, unknown>, id?: string) => { try { await save.mutateAsync({ id, values }); return true; } catch (e) { void message.error(errorText(e)); return false; } } };
}

export function Medicines({ memberId, said, typing, reading }: { memberId: string; said?: string; typing: Typing; /** The assessment is only read: the list stands as it is on the health record now. */ reading?: boolean }) {
  const { can, meta } = useMeta(); const see = can('medication.view'); const today = agencyToday(); const q = useRecords('medication', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['active', 'on_hold'] }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }, see);
  const rows = q.data?.records ?? []; if (said !== 'done' && !(said === 'none' && rows.length && !reading)) return null;
  if (!see) return <p className="iv-meds">You don’t have access to the medication list.</p>;
  if (q.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (q.isError) return <p className="iv-meds" role="alert">{errorText(q.error)} <Button type="link" size="small" onClick={() => void q.refetch()}>Retry</Button></p>;
  const added = (m: RecordRow) => m.created_by === meta.user.id && zoned(m.created_at).format('YYYY-MM-DD') === today;
  return (
    <div className="iv-meds">
      {reading && <p>{rows.length ? 'On the health record now:' : 'No medicine is on the health record now.'}</p>}
      {said === 'none' && <p role="status">These are still on the health record. Mark each one stopped.</p>}
      {rows.length > 0 && <ul>{rows.map((m) => <Line key={m.id} m={m} today={today} added={added(m)} may={can('medication.edit') && !reading} typing={typing} />)}</ul>}
      {said === 'done' && can('medication.create') && !reading && <Add memberId={memberId} today={today} typing={typing} />}
    </div>
  );
}

function Line({ m, today, added, may, typing }: { m: RecordRow; today: string; added: boolean; may: boolean; typing: Typing }) {
  const { option } = useMeta(); const { busy, keep } = useKeep(); const [open, setOpen] = useState<'change' | 'stop' | null>(null); const [dose, setDose] = useState(String(m.dose ?? '')); const [often, setOften] = useState(String(m.frequency ?? '')); const [why, setWhy] = useState(''); const [tried, setTried] = useState(false);
  const name = String(m.name ?? ''); const facts = [m.dose, m.frequency, option('med_route', m.route)?.label, m.prescriber && `from ${String(m.prescriber)}`].filter(Boolean).map(String).join(', '); useTyping(m.id, open !== null, typing);
  const pick = (v: string) => { setTried(false); if (v === 'same') { setOpen(null); void keep({ last_verified_on: today }, m.id); } else { setDose(String(m.dose ?? '')); setOften(String(m.frequency ?? '')); setOpen(v as 'change' | 'stop'); } };
  const change = async () => { if (await keep({ dose: dose.trim() || null, frequency: often.trim() || null, last_verified_on: today }, m.id)) setOpen(null); };
  const stop = async () => { setTried(true); if (why.trim()) await keep({ status: 'stopped', stop_date: today, stop_reason: why.trim() }, m.id); };
  return (
    <li>
      <div className="iv-med"><span><b>{name}</b> {facts}</span>{added && may && <Button type="text" size="small" loading={busy} onClick={() => void keep({ status: 'entered_in_error' }, m.id)} aria-label={`Remove ${name}`}>Remove</Button>}</div>
      {!added && may && <Radio.Group aria-label={name} className="cl-choices is-3" disabled={busy} value={open ?? (String(m.last_verified_on ?? '').slice(0, 10) === today ? 'same' : undefined)} onChange={(e) => pick(e.target.value)}>
        {[['same', 'Still takes it'], ['change', 'Changed'], ['stop', 'Stopped']].map(([v, w]) => <Radio key={v} value={v} className="cl-choice">{w}</Radio>)}</Radio.Group>}
      {open === 'change' && <div className="iv-med-form"><label><span>New dose</span><Input size="large" maxLength={100} value={dose} onChange={(e) => setDose(e.target.value)} /></label><label><span>How often</span><AutoComplete size="large" options={OFTEN} value={often} onChange={setOften} /></label><Button loading={busy} onClick={() => void change()}>Save change</Button></div>}
      {open === 'stop' && <div className="iv-med-form"><label className="is-wide"><span>Why did they stop?</span><Input size="large" maxLength={300} status={tried && !why.trim() ? 'error' : undefined} value={why} onChange={(e) => setWhy(e.target.value)} />{tried && !why.trim() && <em role="alert">Say why, even in a few words.</em>}</label><Button loading={busy} onClick={() => void stop()}>Save as stopped</Button></div>}
    </li>
  );
}

function Add({ memberId, today, typing }: { memberId: string; today: string; typing: Typing }) {
  const { picklist } = useMeta(); const { busy, keep } = useKeep(); const [v, setV] = useState(NEW); const [more, setMore] = useState(false); const [tried, setTried] = useState(false); const set = (p: Partial<typeof NEW>) => setV((was) => ({ ...was, ...p }));
  useTyping('new', Object.values(v).some((x) => Boolean(x?.trim())), typing); const bad = tried && !v.name.trim();
  const add = async () => { setTried(true); if (!v.name.trim()) return; if (await keep({ member_id: memberId, name: v.name.trim(), dose: v.dose.trim() || null, frequency: v.frequency.trim() || null, route: v.route ?? null, prescriber: v.prescriber.trim() || null, source: 'member', status: 'active', last_verified_on: today })) { setV(NEW); setTried(false); } };
  return (
    <div className="iv-med-add">
      <p>Read it off the bottle. If they don’t know the name, write what it’s for, like “blood pressure pill.”</p>
      <div className="iv-med-form is-new">
        <label className="is-name"><span>Name, or what it’s for</span><DrugName kind="drug" size="large" status={bad ? 'error' : undefined} value={v.name} onChange={(name) => set({ name })} />{bad && <em role="alert">Write the name, or what it’s for.</em>}</label>
        <label><span>Dose</span><Input size="large" maxLength={100} value={v.dose} onChange={(e) => set({ dose: e.target.value })} /></label>
        <label><span>How often</span><AutoComplete size="large" options={OFTEN} value={v.frequency} onChange={(frequency) => set({ frequency })} /></label>
        {more && <><label><span>How it’s taken</span><Select size="large" allowClear value={v.route} onChange={(route) => set({ route })} options={(picklist('med_route')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></label>
          <label><span>Who prescribed it</span><Input size="large" maxLength={200} value={v.prescriber} onChange={(e) => set({ prescriber: e.target.value })} /></label></>}
      </div>
      <div className="iv-med-do"><Button loading={busy} onClick={() => void add()}>Add medicine</Button><Button type="text" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Fewer details' : 'More details'}</Button></div>
    </div>
  );
}
