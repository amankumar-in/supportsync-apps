// The eligibility checklist and other programs on a referral (research CM-012, CM-022). Precedent: Salesforce Health Cloud's assessment with its
// evaluated result: one section per Population of Focus, the result beside its title, the state's words on each box.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Collapse, Input, Modal, Segmented, Tag, Typography } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { formatDate, formatDateTime } from '../../lib/format';
import { UserInput } from '../../platform/FieldInput';

interface Item { id: string; label: string; heading: boolean; sub: boolean; tick: { byName: string; at: string; note?: string | null } | null }
interface Table { table: string; title: string; rule: string; result: 'meets' | 'not_ascertained' | 'needs_review' | 'does_not_meet'; decision: { byName: string; at: string; reason: string } | null; items: Item[] }
interface Checklist {
  version: string; notLoaded: string[]; age: number | null; dateUsed: string; ageGroup: 'adult' | 'child' | null; locked: { byName: string; at: string } | null; may: boolean; tables: Table[];
  otherPrograms: Array<{ id: string; label: string; answer: 'yes' | 'no' | 'unsure' | null }>; reviews: number;
}
const RESULT = { meets: ['green', 'Meets'], not_ascertained: ['default', 'Not ascertained'], needs_review: ['gold', 'Needs review'], does_not_meet: ['default', 'Does not meet'] } as const;

export function Criteria({ referralId, editable }: { referralId: string; editable: boolean }) {
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const key = ['referral-checklist', referralId];
  const q = useQuery({ queryKey: key, queryFn: () => act<Checklist>('get_referral_checklist', { referral_id: referralId }) });
  const [open, setOpen] = useState<string[]>([]);
  const [deciding, setDeciding] = useState<{ table: string; decision: 'meets' | 'does_not_meet'; reason: string } | null>(null);
  const [reviewer, setReviewer] = useState<string | null | undefined>(undefined);
  const d = q.data;
  if (!d) return null;
  const run = async (name: string, input: Record<string, unknown>, done?: string) => {
    try { await act(name, { referral_id: referralId, ...input }); if (done) void message.success(done); await qc.invalidateQueries({ queryKey: key }); return true; }
    catch (e) { void message.error((e as Error).message); return false; }
  };
  const may = editable && d.may && !d.locked;
  return (
    <section className="ri-section ri-criteria" aria-label="Eligibility checklist">
      <Typography.Title level={5}>Eligibility checklist</Typography.Title>
      {d.age === null
        ? <p className="l-quiet">Record the date of birth to open the checklist. It decides which tables apply.</p>
        : <p className="ri-small l-quiet">{d.ageGroup === 'adult' ? 'Adult' : 'Child and youth'} tables: age {d.age} on {formatDate(d.dateUsed)}. {d.version}.{d.notLoaded.length > 0 && ` Not loaded yet: ${d.notLoaded.join(', ')}.`} A blank box means not ascertained, not no.{d.locked ? ` Locked by ${d.locked.byName}, ${formatDateTime(d.locked.at)}.` : ''}</p>}
      {d.age !== null && <Collapse ghost className="ri-history" activeKey={open} onChange={(k) => setOpen(k as string[])} items={d.tables.map((t) => ({
        key: t.table,
        label: <span className="l-mid l-iflex l-wrap l-g8">{t.title}<Tag color={RESULT[t.result][0]} variant="outlined">{RESULT[t.result][1]}</Tag></span>,
        children: (
          <div className="l-grid l-g8 l-left">
            {t.items.map((i) => i.heading
              ? <Typography.Text key={i.id} type="secondary">{i.label}</Typography.Text>
              : (
                <div key={i.id} className={i.sub ? 'ri-crit-sub' : ''}>
                  <Checkbox checked={Boolean(i.tick)} disabled={!may} onChange={(e) => void run('tick_referral_criterion', { item: i.id, ticked: e.target.checked })}>{i.label}</Checkbox>
                  {i.tick && <div className="ri-crit-by ri-small l-quiet">{i.tick.byName}, {formatDateTime(i.tick.at)}{i.tick.note ? `. ${i.tick.note}` : ''}</div>}
                </div>
              ))}
            <p className="ri-small l-quiet">Rule: {t.rule}.{t.decision ? ` Decided by ${t.decision.byName}: ${t.decision.reason}` : ''}</p>
            {may && (t.result === 'needs_review' || t.decision) && <Button size="small" onClick={() => setDeciding({ table: t.table, decision: 'meets', reason: '' })}>Decide</Button>}
          </div>
        ),
      }))} />}
      <Typography.Title level={5} className="ss-gap-top">Other programs</Typography.Title>
      <div className="l-grid l-g8">
        {d.otherPrograms.map((p) => (
          <div key={p.id} className="ri-program-row">
            <span id={`prog-${p.id}`}>{p.label}</span>
            <Segmented aria-labelledby={`prog-${p.id}`} size="small" disabled={!editable} value={p.answer ?? ''} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unsure', label: 'Unsure' }]}
              onChange={(v) => void run('answer_other_program', { program: p.id, answer: v })} />
          </div>
        ))}
      </div>
      {editable && (
        <div className="l-mid l-iflex l-wrap l-g8 l-mt12">
          {d.may && !d.locked && d.age !== null && <Button size="small" onClick={() => void modal.confirm({ title: 'Lock the checklist?', content: 'Your name and the time are recorded. To change it, start a new review.', okText: 'Lock', onOk: () => run('lock_referral_checklist', {}, 'Checklist locked') })}>Lock checklist</Button>}
          {d.may && d.locked && <Button size="small" onClick={() => void run('start_referral_review', {}, 'New review started')}>Start a new review</Button>}
          <Button size="small" onClick={() => setReviewer(null)}>Ask for a second review</Button>
        </div>
      )}
      <Modal title="Decide this population" open={Boolean(deciding)} onCancel={() => setDeciding(null)} okText="Record decision" okButtonProps={{ disabled: !deciding?.reason.trim() }} destroyOnHidden
        onOk={async () => { if (deciding && await run('decide_referral_population', deciding, 'Decision recorded')) setDeciding(null); }}>
        {deciding && (
          <div className="ri-match l-grid l-g12">
            <Segmented block value={deciding.decision} onChange={(v) => setDeciding({ ...deciding, decision: v as 'meets' })} options={[{ value: 'meets', label: 'Meets' }, { value: 'does_not_meet', label: 'Does not meet' }]} />
            <Input.TextArea aria-label="Reason" placeholder="Reason" rows={3} maxLength={1000} value={deciding.reason} onChange={(e) => setDeciding({ ...deciding, reason: e.target.value })} />
          </div>
        )}
      </Modal>
      <Modal title="Ask for a second review" open={reviewer !== undefined} onCancel={() => setReviewer(undefined)} okText="Ask" okButtonProps={{ disabled: !reviewer }} destroyOnHidden
        onOk={async () => { if (reviewer && await run('ask_second_eligibility_review', { user_id: reviewer }, 'Task created')) setReviewer(undefined); }}>
        <UserInput value={reviewer ?? undefined} onChange={(v: unknown) => setReviewer((v as string) || null)} />
      </Modal>
    </section>
  );
}
