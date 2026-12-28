// Medication reconciliation: the list on file against what the member, the bottles or the discharge papers say. One decision per medication; what needs the
// prescriber becomes a task. Precedent: Epic's reconcile list (continue, change, stop) with "mark as reviewed".
import { App, Button, Checkbox, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DrugName } from '../../../platform/DrugName';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { cPost, errorText } from '../api';
import '../../../styles/health-record.css';
import '../../../styles/member-health.css';

interface Item { key: string; medication_id?: string; name: string; now?: string; allergy?: string; action?: 'continue' | 'change' | 'stop' | 'new' | 'clarify'; new_dose?: string; new_frequency?: string; note?: string }
type Action = 'continue' | 'change' | 'stop' | 'clarify';
const ACTIONS: Array<{ value: Action; label: string }> = [{ value: 'continue', label: 'Continue' }, { value: 'change', label: 'Change' }, { value: 'stop', label: 'Stop' }, { value: 'clarify', label: 'Ask prescriber' }];

export function ReconcileModal({ reconciliation, meds, onClose, onDone }: { reconciliation: RecordRow; meds: RecordRow[]; onClose: () => void; onDone: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [tried, setTried] = useState(false);
  const [items, setItems] = useState<Item[]>(meds.map((m) => ({ key: m.id, medication_id: m.id, name: String(m.name ?? ''), allergy: m.allergy_warning ? String(m.allergy_warning) : undefined, now: [m.dose, m.frequency].filter(Boolean).map(String).join(', ') })));
  const [sources, setSources] = useState<string[]>([]); const [hasList, setHasList] = useState(false); const [told, setTold] = useState(false);
  const set = (key: string, patch: Partial<Item>) => setItems((was) => was.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const fault = (it: Item) => (!it.action ? 'Say what happens with this one.' : it.action === 'new' && !it.name.trim() ? 'Medicine is required.' : it.action === 'change' && !it.new_dose?.trim() && !it.new_frequency?.trim() ? 'Enter the new dose or frequency.' : it.action === 'stop' && !it.note?.trim() ? 'Reason is required.' : null);
  const undecided = items.filter((x) => !x.action).length;
  const save = async () => {
    setTried(true); if (items.some(fault) || !sources.length) return; setBusy(true);
    try { const r = await cPost<{ needsPrescriber: number }>(`/medication-reconciliations/${reconciliation.id}/complete`, { items: items.map(({ key: _k, now: _n, allergy: _a, ...i }) => i), sources, memberHasList: hasList, prescriberNotified: told }); void message.success(r.needsPrescriber ? 'Saved. A task to ask the prescriber was created.' : 'List checked'); onDone(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Go through the medicines" width={720} okText="Save the list" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <Form layout="vertical" requiredMark={false}>
        <Form.Item label="Compared with" required validateStatus={tried && !sources.length ? 'error' : undefined} help={tried && !sources.length ? 'Choose at least one source.' : undefined}><Select mode="multiple" aria-label="Compared with" value={sources} onChange={setSources} options={(picklist('med_source')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        {undecided > 1 && <div className="mhl-bar"><span>{items.length - undecided} of {items.length} decided</span><Button onClick={() => setItems((was) => was.map((x) => (x.action ? x : { ...x, action: 'continue' })))}>The other {undecided} continue unchanged</Button></div>}
        <ul className="hr-rec">{items.map((it) => { const wrong = tried ? fault(it) : null; return (
          <li key={it.key}>
            <div className="hr-rec-what">{it.medication_id ? <><b>{it.name}</b><span>{it.now}</span>{it.allergy && <span className="hr-rec-allergy"><Icon name="warning" />{it.allergy}</span>}</> : <DrugName kind="drug" value={it.name} onChange={(v) => set(it.key, { name: v })} placeholder="New medicine" aria-label="New medicine" />}</div>
            {it.action === 'new' ? <Button type="text" icon={<Icon name="trash" />} aria-label={`Remove ${it.name || 'new medicine'}`} onClick={() => setItems((was) => was.filter((x) => x.key !== it.key))} /> : <Choose<Action> label={`Action for ${it.name}`} value={it.action} onChange={(action) => set(it.key, { action })} options={ACTIONS} />}
            {(it.action === 'change' || it.action === 'new') && <div className="hr-rec-more"><Input placeholder="Dose, such as 10 mg" value={it.new_dose} onChange={(e) => set(it.key, { new_dose: e.target.value })} aria-label="Dose" /><Input placeholder="Frequency" value={it.new_frequency} onChange={(e) => set(it.key, { new_frequency: e.target.value })} aria-label="Frequency" /></div>}
            {(it.action === 'stop' || it.action === 'clarify') && <div className="hr-rec-more"><Input placeholder={it.action === 'stop' ? 'Reason it was stopped' : 'Questions for prescriber'} value={it.note} onChange={(e) => set(it.key, { note: e.target.value })} aria-label={it.action === 'stop' ? 'Reason' : 'Questions for prescriber'} /></div>}
            {wrong && <p className="hr-rec-wrong"><Icon name="warning" />{wrong}</p>}
          </li>
        ); })}</ul>
        <Button icon={<Icon name="plus" />} onClick={() => setItems((was) => [...was, { key: crypto.randomUUID(), name: '', action: 'new' }])}>Add a medicine that is missing</Button>
        <div className="hr-checks"><Checkbox checked={hasList} onChange={(e) => setHasList(e.target.checked)}>The member has the current list</Checkbox><Checkbox checked={told} onChange={(e) => setTold(e.target.checked)}>The prescriber was told about the differences</Checkbox></div>
      </Form>
    </Modal>
  );
}
