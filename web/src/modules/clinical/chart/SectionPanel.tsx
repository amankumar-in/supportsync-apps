// The one panel for adding and editing a part of the health record, as drawn (design/member-pages): "none" or what there is, each entry closed to its name with Edit, the open one with its
// fields, one more below, who said so, and Cancel beside Save. Nothing is written before Save. Precedent: the side panel of a list of entries in athenaOne and Elation.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Dropdown, Form, Radio, Select } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { agencyToday } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput, FieldInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { StopMedication, type AnswerKind } from './HealthEntry';

export type PanelKind = 'allergies' | 'medications' | 'problems' | 'procedure' | 'family' | 'social';
interface Kind { object: string; title: string; one: string; name: string; fields: string[]; has: string; /** What an entry is headed by, when it is not its name. */ head?: string; fixed?: (kind: PanelKind) => Record<string, unknown> }
const KINDS: Record<PanelKind, Kind> = {
  allergies: { object: 'allergy', title: 'Allergies', one: 'Allergy', name: 'allergen', has: 'Has allergies', fields: ['allergen', 'reaction', 'severity'], fixed: () => ({ status: 'active' }) },
  medications: { object: 'medication', title: 'Medicines', one: 'Medicine', name: 'name', has: 'Has medicines', fields: ['name', 'dose', 'frequency', 'indication'], fixed: () => ({ status: 'active' }) },
  problems: { object: 'diagnosis', title: 'Conditions', one: 'Condition', name: 'description', has: 'Has conditions', fields: ['onset_date', 'notes'] },
  procedure: { object: 'health_history', title: 'Surgeries and procedures', one: 'Surgery or procedure', name: 'name', has: 'Has surgeries', fields: ['name', 'happened_on', 'detail'], fixed: (kind) => ({ kind }) },
  family: { object: 'health_history', title: 'Family history', one: 'Relative', name: 'name', head: 'relationship', has: 'Has history', fields: ['relationship', 'name', 'age_at_onset', 'deceased', 'detail'], fixed: (kind) => ({ kind }) },
  social: { object: 'health_history', title: 'Social history', one: 'Social history', name: 'name', has: 'Has history', fields: ['name', 'detail'], fixed: (kind) => ({ kind }) },
};
type Values = Record<string, unknown>;
const FAMILY_WORDS: Record<string, string> = { relationship: 'Who', name: 'Condition', age_at_onset: 'Age when it began', deceased: 'Living' };

/** An open entry is named by its first field. Only once that field has scrolled out of view does its name stand on top. */
function Stuck({ words }: { words: string }) {
  const [gone, setGone] = useState(false); const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const at = mark.current?.parentElement?.querySelector('.ant-form-item'); if (!at) return;
    const seen = new IntersectionObserver(([x]) => setGone(Boolean(x && !x.isIntersecting && x.boundingClientRect.top < (x.rootBounds?.top ?? 0))), { root: at.closest('.ant-drawer-body') });
    seen.observe(at); return () => seen.disconnect();
  }, []);
  return <><span ref={mark} />{gone && <div className="sec-stuck" aria-hidden><b>{words}</b></div>}</>;
}

export function SectionPanel({ part, memberId, memberName, rows, none, mayAdd, mayNone, first, onClose, onSaved, onDetails, onPickCondition }: {
  part: PanelKind; memberId: string; /** Said where the member is who reported it. */ memberName: string; rows: RecordRow[];
  /** Somebody asked and was told there is nothing, or that it is not known, and who said so. */ none: { source?: string; answer: 'none' | 'unknown' } | null;
  mayAdd: boolean; mayNone: boolean; /** A new condition is looked up in the code list, in a window of its own that takes this panel’s place. */ onPickCondition: () => void;
  /** The entry that stands open from the start. */ first?: string;
  onClose: () => void; onSaved: () => void; /** The entry with its history and all its details. */ onDetails: (r: RecordRow) => void;
}) {
  const k = KINDS[part]; const { can, field, picklist } = useMeta(); const { message, modal } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm<{ old: Record<string, Values>; added: Values[] }>();
  const [open, setOpen] = useState<string[]>(first ? [first] : []); const [gone, setGone] = useState<string[]>([]); const [added, setAdded] = useState<number[]>(!rows.length && !none && mayAdd && part !== 'problems' ? [0] : []);
  const [says, setSays] = useState<'none' | 'unknown' | 'has'>(none?.answer ?? 'has'); const [source, setSource] = useState(none?.source ?? 'member'); const [on, setOn] = useState(agencyToday()); const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState<RecordRow | null>(null); const phone = useSize() === 'phone'; const [detail, setDetail] = useState<string[]>([]);
  const left = rows.filter((r) => !gone.includes(r.id)); const mayEdit = can(`${k.object}.edit`);
  const start = Object.fromEntries(rows.map((r) => [r.id, Object.fromEntries(k.fields.map((f) => [f, r[f] ?? null]))]));
  const addOne = () => { if (part === 'problems') { onPickCondition(); return; } setSays('has'); setAdded((a) => [...a, (a.at(-1) ?? -1) + 1]); };
  const choose = (v: 'none' | 'unknown' | 'has') => {
    // Nothing is taken off the record by an answer: what is listed is removed first, and the panel says so.
    if (v !== 'has' && left.length) { void message.info(`${part === 'medications' ? 'Stop the medicines' : part === 'problems' ? 'Mark the conditions resolved' : 'Remove what is listed'} first, then choose ${v === 'none' ? 'None' : 'Not known'}.`); return; }
    setSays(v); if (v !== 'has') setAdded([]); else if (!rows.length && !added.length && mayAdd) addOne(); };
  const remove = (r: RecordRow) => {
    if (part === 'medications') { setStopping(r); return; }
    setGone((g) => [...g, r.id]);
  };
  const save = async () => {
    const valid = await form.validateFields().then(() => true, () => false); if (!valid) return; setBusy(true);
    const all = form.getFieldsValue(true) as { old?: Record<string, Values>; added?: Values[] };
    try {
      for (const id of gone) {
        if (part === 'allergies') await api(`/api/o/allergy/${id}`, { method: 'PATCH', json: { status: 'inactive' } });
        else if (part === 'problems') await api(`/api/o/diagnosis/${id}`, { method: 'PATCH', json: { status: 'resolved' } });
        else await api(`/api/o/${k.object}/${id}`, { method: 'DELETE' });
      }
      for (const r of left) {
        const now = all.old?.[r.id]; if (!now) continue; const changed = Object.fromEntries(Object.entries(now).filter(([f, v]) => String(v ?? '') !== String(r[f] ?? '')));
        if (Object.keys(changed).length) await api(`/api/o/${k.object}/${r.id}`, { method: 'PATCH', json: part === 'allergies' ? { ...changed, source, reviewed_on: on } : changed });
      }
      for (const n of added) { const v = all.added?.[n]; if (v && String(v[k.name] ?? '').trim()) await api(`/api/o/${k.object}`, { json: { member_id: memberId, source, ...(part === 'allergies' ? { reviewed_on: on } : null), ...k.fixed?.(part), ...v } }); }
      if (says !== 'has' && !left.length) {
        if (says === 'unknown') await act('record_none_reported', { member_id: memberId, section: part, answer: 'unknown', source, on });
        else if (part === 'allergies') await act('record_no_known_allergies', { member_id: memberId, source, on });
        else if (part === 'medications') await act('record_no_medications', { member_id: memberId, source, on });
        else await act('record_none_reported', { member_id: memberId, section: part as AnswerKind, source, on });
      }
      void message.success('Saved'); await client.invalidateQueries(); onSaved();
    } catch (e) { void message.error(errorText(e)); void client.invalidateQueries(); }
    finally { setBusy(false); }
  };
  const back = () => { if (gone.length && !form.isFieldsTouched()) modal.confirm({ title: 'Close without saving?', content: 'What you removed stays on the record.', okText: 'Close', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };

  // A part with "Details" opens its box only for somebody who wants it, or when something is written there.
  const inputs = (at: Array<string | number>, has?: unknown) => k.fields.map((key) => {
    if (part === 'family' && key === 'detail' && !has && !detail.includes(at.join('.'))) return <Button key={key} className="sec-add" icon={<Icon name="plus" />} onClick={() => setDetail((d) => [...d, at.join('.')])}>Details</Button>;
    const f = field(k.object, key); if (!f) return null;
    const few = f.type === 'picklist' && f.picklist ? (picklist(f.picklist)?.options ?? []).filter((o) => o.active !== false && o.value !== 'unknown') : [];
    return (
      <Form.Item key={key} className={part === 'family' && (key === 'age_at_onset' || key === 'deceased') ? 'sec-half' : undefined} name={[...at, key]} label={(part === 'family' ? FAMILY_WORDS[key] : undefined) ?? (key === 'allergen' ? 'Allergic to' : part === 'medications' && key === 'name' ? 'Medicine' : f.label)} rules={f.required || (part === 'family' && key === 'relationship') ? [{ required: true, whitespace: f.type === 'text', message: `${key === 'relationship' ? 'Who' : part === 'medications' && key === 'name' ? 'Medicine' : key === 'allergen' ? 'Allergic to' : f.label} is required.` }] : []}>
        {key === 'deceased' ? <Radio.Group className="sec-pick" optionType="button" options={[{ value: false, label: 'Yes' }, { value: true, label: 'No' }]} />
          : key === 'severity' && few.length ? <Radio.Group className="sec-pick is-severity" optionType="button" options={few.map((o) => ({ value: o.value, label: o.label }))} /> : <FieldInput field={f} />}
      </Form.Item>
    );
  });
  const headOf = (r: RecordRow) => { const f = k.head ? field(k.object, k.head) : undefined; const v = k.head ? r[k.head] : null; return (v && f?.picklist ? picklist(f.picklist)?.options.find((o) => o.value === v)?.label : null) ?? String(r[k.name] ?? ''); };
  const severity = (v: unknown) => (v && v !== 'unknown' ? picklist(field(k.object, 'severity')?.picklist ?? '')?.options.find((o) => o.value === v)?.label.toLowerCase() : null);
  const words = (r: RecordRow) => part === 'family' ? [r.relationship ? r.name : null, r.age_at_onset ? `at about ${String(r.age_at_onset)}` : null].filter(Boolean).join(', ') : [...k.fields.filter((f) => f !== k.name && r[f] && typeof r[f] === 'string' && field(k.object, f)?.type === 'text').map((f) => String(r[f])), part === 'allergies' ? severity(r.severity) : null].filter(Boolean).join(', ');

  return (
    <Drawer open rootClassName="sec-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={back} title={k.title} footer={<div className="sec-foot"><Button onClick={back}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save</Button></div>}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ old: start }} onFinish={() => void save()}>
        {mayNone && (
          <Radio.Group className="sec-pick sec-has" optionType="button" value={says} onChange={(e) => choose(e.target.value as 'none' | 'unknown' | 'has')} aria-label={k.title}
            options={[{ value: 'none', label: 'None' }, { value: 'unknown', label: 'Not known' }, { value: 'has', label: k.has }]} />
        )}
        <ul className="sec-list">
          {left.map((r) => (
            <li key={r.id} className={open.includes(r.id) ? 'is-open' : undefined}>
              <div className="sec-head">{!open.includes(r.id) && <span><b>{headOf(r)}</b>{words(r) && <small>{words(r)}</small>}</span>}
                {!open.includes(r.id) && (mayEdit ? <Button onClick={() => setOpen((o) => [...o, r.id])} aria-label={`Edit ${headOf(r)}`}>Edit</Button> : <Button onClick={() => onDetails(r)}>Open</Button>)}
                {open.includes(r.id) && k.object !== 'health_history' && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [{ key: 'all', label: 'History and all details', onClick: () => onDetails(r) }] }}><Button type="text" shape="circle" icon={<Icon name="more" />} aria-label={`More for ${headOf(r)}`} /></Dropdown>}
              </div>
              {open.includes(r.id) && (
                <>
                  <Stuck words={headOf(r)} />
                  {inputs(['old', r.id], r.detail)}
                  <div className="sec-under">
                    {(part === 'procedure' || part === 'family' || part === 'social' ? can('health_history.delete') : mayEdit) && <Button type="link" danger icon={<Icon name="trash" />} onClick={() => remove(r)}>{part === 'medications' ? 'Stop' : part === 'problems' ? 'Mark resolved:' : 'Remove'} {headOf(r).toLowerCase()}</Button>}
                  </div>
                </>
              )}
            </li>
          ))}
          {added.map((n) => (
            <li key={`new-${n}`} className="is-open">
              <div className="sec-head"><Button type="text" shape="circle" icon={<Icon name="close" />} aria-label={`Do not add this ${k.one.toLowerCase()}`} onClick={() => setAdded((a) => a.filter((x) => x !== n))} /></div>
              {inputs(['added', n])}
            </li>
          ))}
        </ul>
        {mayAdd && <Button className="sec-add" icon={<Icon name="plus" />} onClick={addOne}>{k.one}</Button>}
        <div className="sec-when">
          <label className="sec-said">Reported by<Select aria-label="Reported by" value={source} onChange={setSource} options={(picklist('med_source')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.value === 'member' ? memberName : o.label }))} /></label>
          {(part === 'allergies' || part === 'family' || says !== 'has') && <label className="sec-said">Date<DateInput aria-label="Date" value={on} onChange={(v: unknown) => setOn(String(v ?? '') || agencyToday())} /></label>}
        </div>
      </Form>
      {stopping && <StopMedication med={stopping} onClose={() => setStopping(null)} onDone={() => { setStopping(null); void client.invalidateQueries(); }} />}
    </Drawer>
  );
}
