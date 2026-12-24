// A directory listing in one panel, for three kinds of work: a manager adds or changes it, a staff member suggests changes, a manager corrects a suggestion before accepting it. Precedent: "suggest an edit" of findhelp.
import { App, Button, Drawer, Form, Input, Select, Switch } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { FieldInput, LookupInput, TimeInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Fold, Notice, Section } from '../../ui/Page';
import { FormError, placeError, required } from '../billing/shared';
import { act } from '../cards/data';
import { useNeeds } from '../clinical/referrals/NewReferral';
import { DAYS, HOW, zipRule, type Day, type Hours } from './data';

const DAY: Record<Day, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
/** Opening hours by day, any number of times a day. "Same as" takes the day above, which is what most weeks look like. */
export function HoursInput({ value, onChange, id }: { value?: Hours | null; onChange?: (v: Hours | null) => void; id?: string }) {
  const h = value ?? {}; const days = h.days ?? {}; const put = (d: Day, spans: Array<[string, string]>) => { const next = { ...days, [d]: spans }; if (!spans.length) delete next[d]; onChange?.(Object.keys(next).length ? { days: next } : null); };
  return (
    <div className="rd-hours" id={id} role="group" aria-label="Hours">
      <label className="rd-always"><Switch size="small" checked={h.always === true} onChange={(on) => onChange?.(on ? { always: true } : null)} aria-label="Open 24 hours, every day" /> Open 24 hours, every day</label>
      {!h.always && DAYS.map((d, i) => {
        const spans = days[d] ?? []; const above = i ? days[DAYS[i - 1]!] ?? [] : []; const set = (k: number, at: 0 | 1, t: string | null) => put(d, spans.map((s, n) => (n === k ? (at ? [s[0], t ?? ''] : [t ?? '', s[1]]) : s)));
        return (
          <div key={d} className="rd-day"><b>{DAY[d]}</b>
            <div>{spans.length ? spans.map((s, k) => <span key={k} className="rd-span"><TimeInput value={s[0] || undefined} onChange={(t) => set(k, 0, t as string | null)} aria-label={`${DAY[d]}, opens`} /><i>to</i><TimeInput value={s[1] || undefined} onChange={(t) => set(k, 1, t as string | null)} aria-label={`${DAY[d]}, closes`} /><Button type="text" icon={<Icon name="close" />} aria-label={`Remove hours on ${DAY[d]}`} onClick={() => put(d, spans.filter((_, n) => n !== k))} /></span>) : <span className="rd-shut">Closed</span>}</div>
            <span className="bl-row">{!spans.length && above.length > 0 && <Button size="small" type="text" onClick={() => put(d, above)}>Same as {DAY[DAYS[i - 1]!]}</Button>}<Button size="small" type="text" icon={<Icon name="plus" />} aria-label={`Add hours on ${DAY[d]}`} onClick={() => put(d, [...spans, spans.length ? ['', ''] : ['09:00', '17:00']])} /></span>
          </div>);
      })}
    </div>
  );
}

type Values = Record<string, unknown>; const FACTS = ['name', 'needs', 'description', 'eligibility', 'groups', 'documents_needed', 'hours', 'hours_note', 'phone', 'email', 'website', 'street', 'unit', 'city', 'state', 'zip', 'county', 'service_area', 'languages', 'cost', 'cost_note', 'accepting', 'how_to_apply'];
const OWN = [...FACTS, 'organization_id', 'confidential_address', 'private_address', 'translations', 'staff_notes']; const TEXTS: Array<[string, string]> = [['description', 'Services offered'], ['eligibility', 'Who is eligible'], ['documents_needed', 'Documents to bring'], ['how_to_apply', 'How to apply'], ['hours_note', 'Notes on hours'], ['cost_note', 'Notes on cost']];
const blank = (v: unknown) => v === undefined || v === '' || (Array.isArray(v) && !v.length) ? null : v; const same = (a: unknown, b: unknown) => JSON.stringify(blank(a) ?? null) === JSON.stringify(blank(b) ?? null);
/** `suggest`: only the facts of the listing, kept as a suggestion. `accept` is a suggestion that is corrected and then accepted. */
export function ListingForm({ listing, mode, accept, onClose, onSaved }: { listing?: RecordRow | null; mode: 'manage' | 'suggest'; accept?: { id: string; changes: Values | null }; onClose: () => void; onSaved?: (id: string) => void }) {
  const { object, picklist } = useMeta(); const { message, modal } = App.useApp(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const needs = useNeeds().data ?? []; const def = object('resource'); const manage = mode === 'manage'; const keys = manage ? OWN : FACTS;
  const hidden = Form.useWatch('confidential_address', { form, preserve: true }) === true;
  const initial: Values = listing ? { ...Object.fromEntries(keys.map((k) => [k, listing[k] ?? undefined])), ...(accept?.changes ?? {}) } : { state: 'CA', accepting: 'unknown', cost: 'unknown', languages: ['english'] };
  const [langs, setLangs] = useState<string[]>(() => { const have = Object.keys((listing?.translations ?? {}) as object); return have.includes('spanish') ? have : ['spanish', ...have]; }); const languages = (picklist('language')?.options ?? []).filter((o) => o.active !== false && !['english', 'american_sign_language', 'other'].includes(o.value));
  const field = (k: string, props: { must?: boolean } = {}) => { const f = def?.fields.find((x) => x.key === k); return f && <Form.Item key={k} name={k} label={f.label} rules={props.must ? [required(f.label)] : undefined}><FieldInput field={f} initialLabel={listing?._labels?.[k]} /></Form.Item>; };
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async () => {
    setError(null); const wrong = await form.validateFields().then(() => null, (e: { errorFields?: Array<{ name: Array<string | number> }> }) => e.errorFields?.[0]?.name ?? []); if (wrong) { if (wrong.length) form.scrollToField(wrong as never, { block: 'center' }); return; } const v = form.getFieldsValue(true) as Values;
    const words = Object.fromEntries(Object.entries((v.translations ?? {}) as Record<string, Record<string, string>>).map(([l, t]) => [l, Object.fromEntries(Object.entries(t ?? {}).filter(([, x]) => x?.trim()))]).filter(([, t]) => Object.keys(t as object).length)); const all: Values = { ...v, ...(manage ? { translations: Object.keys(words).length ? words : null } : {}) };
    const changed = Object.fromEntries(keys.filter((k) => !same(all[k], listing?.[k])).map((k) => [k, blank(all[k])])); setBusy(true);
    try {
      if (accept) { await act('decide_resource_suggestion', { suggestion_id: accept.id, decision: 'accept', values: Object.fromEntries(Object.entries(changed).filter(([k]) => FACTS.includes(k))), verified_how: v.verified_how }); message.success('Suggestion accepted'); onSaved?.(listing!.id); }
      else if (!manage) { await act('suggest_resource_change', { resource_id: listing!.id, kind: 'edit', changes: changed, note: (v.note as string)?.trim() || null }); message.success('Suggestion sent'); onSaved?.(listing!.id); }
      else { const saved = await act<RecordRow>('save_resource', { resource_id: listing?.id ?? null, values: changed, verified_how: v.verified_how && v.verified_how !== 'no' ? v.verified_how : null }); message.success('Listing saved'); onSaved?.(saved.id); }
      onClose();
    } catch (e) { setError(placeError(form as never, e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open size={640} onClose={close} rootClassName="bl-phone-drawer" destroyOnHidden title={accept ? 'Correct and accept' : !manage ? 'Suggest a change' : listing ? 'Edit listing' : 'New listing'}
      footer={<div className="bl-dialog-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>{accept ? 'Accept' : manage ? 'Save listing' : 'Send suggestion'}</Button></div>}>
      <Form form={form} className="rd-form" layout="vertical" requiredMark="optional" initialValues={initial}>
        <Section title="Program">
          {field('name', { must: true })}
          {manage && !accept && <Form.Item name="organization_id" label="Organization"><LookupInput object="organization" initialLabel={listing?._labels?.organization_id} /></Form.Item>}
          <Form.Item name="needs" label="Needs" rules={[required('Needs')]}><Select mode="multiple" placeholder="Select" showSearch={searchBox(needs.length)} options={needs.map((n) => ({ value: n.id, label: String(n.name) }))} /></Form.Item>
          {field('description', { must: true })}{field('accepting', { must: true })}{field('how_to_apply')}
        </Section>
        <Section title="Eligibility">{field('groups')}{field('eligibility')}{field('documents_needed')}{field('languages')}<div className="bl-form-row">{field('cost')}{field('cost_note')}</div></Section>
        <Section title="Location and hours">
          {manage && !accept && field('confidential_address')}{hidden ? manage && !accept && field('private_address') : <div className="bl-form-row">{field('street')}{field('unit')}</div>}<div className="bl-form-row">{field('city')}{field('state')}</div><div className="bl-form-row">{!hidden && <Form.Item name="zip" label="ZIP code" rules={[{ pattern: /^\d{5}(-\d{4})?$/, message: zipRule.message }]}><Input inputMode="numeric" maxLength={10} /></Form.Item>}{field('county')}</div>
          {field('service_area')}
          <Form.Item name="hours" label="Hours"><HoursInput /></Form.Item>{field('hours_note')}
        </Section>
        <Section title="Contact details"><div className="bl-form-row">{field('phone')}{field('email')}</div>{field('website')}</Section>
        {manage && !accept && <Section title="Translations">{langs.map((l) => <Fold key={l} title={languages.find((o) => o.value === l)?.label ?? l} summary={TEXTS.filter(([k]) => ((listing?.translations ?? {}) as Record<string, Record<string, string>>)[l]?.[k]).length ? 'On file' : 'None'}>{TEXTS.map(([k, label]) => <Form.Item key={k} name={['translations', l, k]} label={label}><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} maxLength={2000} /></Form.Item>)}</Fold>)}
          <Select className="rd-add-language" value={null} placeholder="Add a language" aria-label="Add a language" showSearch={searchBox(languages.length)} options={languages.filter((o) => !langs.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} onChange={(v: string | null) => { if (v) setLangs([...langs, v]); }} /></Section>}
        {manage && !accept && <Section title="Staff notes"><Form.Item name="staff_notes" aria-label="Staff notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} /></Form.Item></Section>}
        {!manage && <Section title="Why"><Form.Item name="note" label="Where the new details come from"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item></Section>}
        {(accept || (manage && listing)) && <Section title="Verification"><Form.Item name="verified_how" label="Verified today" rules={[required('Verified today')]}><Choose options={accept ? HOW : [...HOW, { value: 'no', label: 'Not verified' }]} /></Form.Item></Section>}
      </Form>
      {!needs.length && <Notice of={[{ tone: 'warn', title: 'No need categories are set up', why: 'An administrator adds them under Referral setup.' }]} />}
      <FormError>{error}</FormError>
    </Drawer>
  );
}
