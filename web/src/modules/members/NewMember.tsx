// A new member in one short panel: who they are, how to reach them, their plan, and what comes next. While somebody types, people who are on file already are named with the way to open them. It ends on the new member's page,
// which leads with the next step. The whole form is one press away and keeps what was typed. Precedents, looked at on Mobbin: Attio's and Zoho CRM's short panels for a new person.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useFormDraft } from '../../lib/form-draft';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords, useSaveRecord } from '../../lib/records';
import { isRequired } from '../../lib/required';
import type { FieldDef, RecordRow } from '../../lib/types';
import { FieldInput, UserInput } from '../../platform/FieldInput';
import { editableFields, formatRules, isNeeded, RecordForm, startValues } from '../../platform/RecordForm';
import { Picks } from '../../ui/Cards';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { ScanCardButton } from '../cards/ScanCardButton';
import { usePlans } from './list-look';

const FIRST = ['first_name', 'last_name', 'date_of_birth', 'phone']; const MATCHED = ['first_name', 'last_name', 'date_of_birth', 'cin', 'phone'];
type Next = 'case' | 'only'; interface Match { id: string; name: string; reasons: string[] }
/** The panel's own answers stand beside the member's fields in the draft; the whole form leaves them alone. */
interface Own { _next?: Next; _program?: string; _manager?: string | null; _plan?: string }

export function NewMember({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { object, can, meta } = useMeta(); const def = object('member')!; const { message } = App.useApp(); const navigate = useNavigate(); const [form] = Form.useForm();
  const fields = useMemo(() => editableFields(def, true), [def]); const add = useSaveRecord('member'); const cover = useSaveRecord('coverage'); const start = useSaveRecord('episode');
  const plans = usePlans(); const programs = useRecords('program', { filters: [{ field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 100 }, open && can('program.view')).data?.records ?? []; const mayCase = can('episode.create') && programs.length > 0; const mayPlan = can('coverage.create') && plans.length > 0;
  const [dirty, setDirty] = useState(false); const [leaving, setLeaving] = useState(false); const [whole, setWhole] = useState(false); const [busy, setBusy] = useState(false); const [refused, setRefused] = useState<string | null>(null);
  /** What is on file already when a later step was refused, so that trying again does not add it a second time. */
  const [made, setMade] = useState<{ member: RecordRow; plan: boolean } | null>(null);
  const draft = useFormDraft('member:new', open && !whole && !made, `${meta.agency.id}:${meta.user.id}`);
  const values = Form.useWatch([], form) as (Record<string, unknown> & Own) | undefined; const next: Next = mayCase ? values?._next ?? 'case' : 'only';
  const cares = [meta.role.key, meta.role.based_on].includes('care_manager'); const first = useMemo(() => ({ ...startValues(fields, meta.user.id), _next: 'case', _manager: cares ? meta.user.id : undefined }), [fields, meta.user.id, cares]);
  useEffect(() => { if (open) { form.resetFields(); form.setFieldsValue(first); setDirty(false); setLeaving(false); setWhole(false); setRefused(null); setMade(null); } }, [open, form, first]);
  // One program is no question.
  const only = programs.length === 1 ? programs[0]!.id : null; useEffect(() => { if (open && only && !form.getFieldValue('_program')) form.setFieldValue('_program', only); }, [open, only, form]);

  // People who are on file already, while the name, the day of birth or a number is typed.
  const typed = JSON.stringify(Object.fromEntries(MATCHED.filter((k) => values?.[k]).map((k) => [k, values![k]]))); const [asked, setAsked] = useState('{}'); useEffect(() => { const t = setTimeout(() => setAsked(typed), 500); return () => clearTimeout(t); }, [typed]);
  const twins = useQuery({ queryKey: ['dup-check', 'member', asked], enabled: open && !made && asked.length > 2, queryFn: () => api<{ askSupervisor?: boolean; candidates: Match[] }>('/api/duplicates/check', { json: { object: 'member', values: JSON.parse(asked) as Record<string, unknown> } }) }).data;

  const known = [...FIRST, 'cin'].flatMap((k) => { const f = fields.get(k); return f ? [f] : []; });
  // What the agency asks for of everybody and nothing fills in by itself stands here too.
  const asks = [...fields.values()].filter((f) => !known.includes(f) && isNeeded(f, values, null) && f.default === undefined && (!f.visibleWhen || f.visibleWhen.in.includes(values?.[f.visibleWhen.field] ?? null)));
  const own = (v: Record<string, unknown>) => Object.fromEntries([...fields.keys()].filter((k) => v[k] !== undefined && v[k] !== null && v[k] !== '').map((k) => [k, v[k]]));

  /** The plan and the case of a member who is on file now, then their page. */
  const finish = async (member: RecordRow, had = false) => {
    const v = form.getFieldsValue(true) as Own; let plan = had;
    try {
      if (v._plan && mayPlan && !plan) { await cover.mutateAsync({ values: { member_id: member.id, payer_id: v._plan } }); plan = true; }
      if (next === 'case' && v._program) await start.mutateAsync({ values: { member_id: member.id, program_id: v._program, ...(v._manager ? { care_manager_id: v._manager } : {}), ...(v._plan ? { payer_id: v._plan } : {}) } });
      void message.success(next === 'case' && v._program ? 'Member added and case opened' : 'Member added'); onClose(); void navigate(memberAddress(member.id));
    } catch (e) { setMade({ member, plan }); setWhole(false); setRefused(e instanceof Error ? e.message : 'Not saved. Try again.'); }
  };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v || busy) return; setBusy(true); setRefused(null);
    try {
      if (made) { await finish(made.member, made.plan); return; }
      const member = await add.mutateAsync({ values: { ...own(form.getFieldsValue(true) as Record<string, unknown>), ...(next === 'only' && cares && fields.has('care_manager_id') && !form.getFieldValue('care_manager_id') ? { care_manager_id: meta.user.id } : {}) } }); draft.drop(); setDirty(false); await finish(member);
    } catch (e) {
      const here = e instanceof ApiError ? e.fields.filter((f) => known.concat(asks).some((k) => k.key === f.path)) : []; form.setFields(here.map((f) => ({ name: f.path, errors: [f.message.replace(/^[^:]+:\s*/, '').replace(/^./, (c) => c.toUpperCase())] })));
      if (!here.length) setRefused(e instanceof Error ? e.message : 'Not saved. Try again.');
    } finally { setBusy(false); }
  };
  const close = () => { if (made) { onClose(); void navigate(memberAddress(made.member.id)); } else if (dirty) setLeaving(true); else onClose(); };

  const field = (f: FieldDef) => <Form.Item key={f.key} name={f.key} label={f.key === 'cin' ? 'Medi-Cal ID' : f.key === 'phone' ? 'Phone' : f.label} rules={[...(isNeeded(f, values, null) ? [{ required: true, message: isRequired(f.label) }] : []), ...formatRules(f)]} validateDebounce={formatRules(f).length ? 700 : undefined}><FieldInput field={f} /></Form.Item>;
  const programName = (p: RecordRow) => String(p._name ?? ''); const program = programs.length <= 4 ? <Choose options={programs.map((p) => ({ value: p.id, label: programName(p) }))} /> : <FieldInput field={{ key: '_program', label: 'Program', type: 'lookup', ref: 'program' }} />;
  const footer = leaving ? (
    <div className="ss-drawer-footer is-leaving" role="alertdialog" aria-label="Unsaved changes">
      <b>Unsaved changes</b><Button danger onClick={() => { draft.drop(); setDirty(false); onClose(); }}>Discard</Button><Button data-saves onClick={() => { void draft.flush(); void message.success('Kept for later'); onClose(); }}>Save for later</Button><Button type="primary" autoFocus onClick={() => setLeaving(false)}>Keep editing</Button>
    </div>
  ) : (
    <div className="ss-drawer-footer">
      <Button onClick={close}>{made ? 'Open the member' : 'Cancel'}</Button><Button type="primary" loading={busy} onClick={() => void save()}>{made ? 'Try again' : next === 'case' ? 'Add member and open case' : 'Add member'}</Button>
    </div>
  );
  return (
    <>
      <Drawer open={open && !whole} title="New member" size="large" className="ss-form-drawer ss-asks mn" destroyOnHidden mask={{ closable: !dirty }} onClose={close} footer={footer}>
        {draft.found && !dirty && !made && <Notice of={[{ tone: 'info', title: `Draft from ${formatDateTime(draft.found.at)}`, action: <><Button size="small" onClick={draft.drop}>Discard draft</Button><Button size="small" onClick={() => { form.setFieldsValue(draft.found!.values); setDirty(true); }}>Continue draft</Button></> }]} />}
        <Notice of={[refused && { tone: 'bad', title: made ? `${String(made.member._name ?? 'The member')} was added. The rest was not saved` : refused, why: made ? refused : undefined },
          Boolean(twins?.candidates.length) && !made && { tone: 'warn', title: twins!.candidates.length === 1 ? 'This person may be on file already' : 'These people may be this person', why: <span className="mn-twins">{twins!.candidates.slice(0, 4).map((c) => <span key={c.id}><Link to={memberAddress(c.id)} onClick={() => { void draft.flush(); onClose(); }}>{c.name}</Link> {c.reasons.join(', ').toLowerCase()}</span>)}</span> },
          Boolean(twins?.askSupervisor) && !made && { tone: 'warn', title: 'Ask a supervisor to check for an existing record', why: 'A record that you cannot open has the same details.' }]} />
        <Form form={form} layout="vertical" requiredMark="optional" onValuesChange={() => { setDirty(true); draft.keep({ ...(form.getFieldsValue(true) as Record<string, unknown>) }); }} onFinish={() => void save()} onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).closest('.ant-picker, .ant-select')) e.preventDefault(); }}>
          {!made && <>
            <div className="mn-scan"><ScanCardButton kind="id" onSaved={(r) => { onClose(); void navigate(memberAddress(r.memberId)); }} /></div>
            <div className="mn-two">{known.filter((f) => f.key !== 'cin').map(field)}</div>
          </>}
          <div className="mn-two">
            {mayPlan && !made?.plan && <Form.Item name="_plan" label="Health plan"><FieldInput field={{ key: '_plan', label: 'Health plan', type: 'lookup', ref: 'payer' }} /></Form.Item>}
            {!made && known.filter((f) => f.key === 'cin').map(field)}
          </div>
          {!made && asks.length > 0 && <div className="mn-two">{asks.map(field)}</div>}
          {!made && <Button type="link" className="mn-more" icon={<Icon name="list" />} onClick={() => setWhole(true)}>More details</Button>}
          {mayCase && <section className="mn-next" aria-labelledby="mn-next">
            <h3 id="mn-next">What comes next?</h3>
            <Form.Item name="_next" noStyle><NextPicks /></Form.Item>
            {next === 'case' && <div className="mn-two">
              <Form.Item name="_program" label="Program" className="mn-whole" rules={[{ required: true, message: isRequired('Program') }]}>{program}</Form.Item>
              <Form.Item name="_manager" label="Care manager"><UserInput members /></Form.Item>
            </div>}
          </section>}
          <button type="submit" hidden aria-hidden />
        </Form>
      </Drawer>
      {/* The whole form over the same answers. Closed without saving, the panel stands as it was. */}
      {open && <RecordForm object="member" carriesOn open={whole} defaults={whole ? own(form.getFieldsValue(true) as Record<string, unknown>) : undefined} onClose={() => setWhole(false)} onSaved={(m) => { draft.drop(); setDirty(false); void finish(m); }} />}
    </>
  );
}
const NextPicks = ({ value, onChange }: { value?: Next; onChange?: (v: Next) => void }) => <Picks label="What comes next?" value={value ?? null} onChange={(v) => onChange?.(v)} options={[{ value: 'case', icon: 'briefcase', label: 'Open a case', note: 'In a program, with a care manager' }, { value: 'only', icon: 'person', label: 'Only add the person', note: 'A case can be opened later' }]} />;
