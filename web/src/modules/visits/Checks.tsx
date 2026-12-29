// What is confirmed at the start of a visit: consent to this kind of visit, who the member is, where they are, and the number to call when the
// connection drops. Each is saved with who confirmed it and when, and stands in the log. Shown beside the visit before it starts, during it and after it.
// Precedents: Epic telehealth check-in (location and callback asked each time), Doxy.me consent before the visit. Requirements: TELE-015, 052 to 058.
import { Alert, Button, Checkbox, Form, Input, Radio, Select } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import { SendConsentButton } from '../consents/SendConsentButton';
import { useForm1, useForms } from '../consents/data';
import { Ask, needed, neededText } from './Ask';
import { saveChecks, type VisitView } from './api';
import { GroupMembers, openInGroup } from './GroupVisit';
import { STATES } from './states';
import type { Tools } from './tools';

const kindWord = (v: VisitView) => (v.checks.consent.type === 'telehealth_audio' ? 'phone' : 'video');

/** How many of the start-of-visit checks are still open. Location and callback are asked only when the member is somewhere else. */
export const openChecks = (v: VisitView): number => { if (v.group) return openInGroup(v); const c = v.checks; const away = v.place !== 'in_person'; return [away && c.consent.missing.length > 0, c.identity.required > 0 && !c.identity.done, away && !c.location, away && !c.callback].filter(Boolean).length; };

function Check({ done, optional, title, children }: { done: boolean; optional?: boolean; title: string; children: ReactNode }) {
  return <li className={`vv-check${done ? ' is-done' : optional ? '' : ' is-open'}`}><Icon name={done ? 'ok' : optional ? 'todo' : 'clock'} label={done ? 'Confirmed' : optional ? 'Optional' : 'Open'} /><div><b>{title}</b>{!done && optional && <small>Optional</small>}{children}</div></li>;
}
const onFile = (h: { place: string; state: string | null }) => [h.place, h.state].filter(Boolean).join(', ');
const by = (s: { byName: string; at: string }) => <small>{s.byName}, {formatDateTime(s.at)}</small>;

/** One member's checks, or each member's own in a group. */
export function Checks(p: Tools & { readOnly?: boolean; onSpoken: (member: { id: string; name: string }) => void }) { return p.v.group ? <GroupMembers {...p} /> : <OneMember {...p} />; }
function OneMember({ v, set, run, busy, readOnly, onSpoken }: Tools & { readOnly?: boolean; onSpoken: (member: { id: string; name: string }) => void }) {
  const { can } = useMeta(); const c = v.checks; const may = v.can.host && !readOnly; const mayAsk = v.can.host; const away = v.place !== 'in_person'; const [picked, setPicked] = useState<string[]>([]); const [form] = Form.useForm();
  const save = (body: Record<string, unknown>) => run(() => saveChecks(v.id, body).then(set)); const spokenAllowed = mayAsk && can('consent.create') && can('signature_request.create');
  // Nothing asks for it here, so it stands after what still has to be done.
  const later = c.identity.required === 0 && !c.identity.done;
  const identity = (
      <Check done={Boolean(c.identity.done)} optional={c.identity.required === 0} title="Identity">
        {c.identity.done ? <><span>{c.identity.done.identifiers.join(', ')}</span>{by(c.identity.done)}</> : may ? (
          <div className="l-grid l-g8 l-left"><Checkbox.Group className="vv-column" options={c.identity.options} value={picked} onChange={(x) => setPicked(x as string[])} aria-label="Identity confirmed by" />
            <Button data-saves size="small" disabled={busy || picked.length < Math.max(1, c.identity.required)} onClick={() => void save({ identity: { identifiers: picked } })}>Confirm identity</Button>{c.identity.required > 1 && picked.length < c.identity.required && <small>{c.identity.required} are needed</small>}</div>
        ) : <span>Not confirmed</span>}
      </Check>
  );
  return (
    <ul className="vv-checks l-list l-grid l-g16">
      {away && (
        <Check done={!c.consent.missing.length} title={`Consent to ${kindWord(v)} visits`}>
          {c.consent.onFile && <span>{c.consent.onFile.method === 'verbal' ? 'Verbal' : 'Signed'}{c.consent.onFile.signedOn ? ` ${formatDate(c.consent.onFile.signedOn)}` : ''}</span>}
          {!c.consent.onFile && !c.consent.missing.length && <span>{v.member ? 'Consented online' : 'No member on this appointment'}</span>}
          {c.consent.missing.map((m) => (
            <div key={m.id} className="l-grid l-g8 l-left"><span>{c.consent.missing.length > 1 || m.name !== v.member?.name ? `${m.name}: ` : ''}{m.waiting ? 'Pending signature' : 'Not on file'}</span>
              {mayAsk && <div className="vv-row">{!m.waiting && <SendConsentButton memberId={m.id} preset={c.consent.type} size="small" label="Send consent" />}{spokenAllowed && <Button data-saves size="small" onClick={() => onSpoken(m)}>Record verbal consent</Button>}</div>}</div>
          ))}
        </Check>
      )}
      {!later && identity}
      {away && (
        <Check done={Boolean(c.location)} title="Member location">
          {c.location ? <><span>{c.location.description}, {c.location.state}{c.location.atHome ? ' (at home)' : ''}</span>{by(c.location)}{c.location.state !== 'CA' && <span className="vv-late">Outside California. Check your agency’s licensing rule.</span>}</> : may ? (
            <Form form={form} layout="vertical" requiredMark={false} size="small" initialValues={{ state: 'CA', place: '' }} onValuesChange={(x: { atHome?: boolean }) => { const home = v.member?.homeOnFile; if (x.atHome && home && !String(form.getFieldValue('place') ?? '').trim()) form.setFields([{ name: 'place', value: home.place, errors: [] }, { name: 'state', value: home.state ?? 'CA' }]); }} onFinish={(x: { place: string; state: string; atHome?: boolean }) => void save({ location: { description: x.place, state: x.state, atHome: x.atHome === true } })}>
              {v.member && (v.member.homeOnFile || v.member.lastKnownPlace) && <small>On file: {v.member.homeOnFile ? onFile(v.member.homeOnFile) : v.member.lastKnownPlace}</small>}
              <div className="vv-place"><Form.Item name="place" rules={neededText('Address')}><Input maxLength={300} placeholder="Address or place" aria-label="Address or place" /></Form.Item><Form.Item name="state"><Select aria-label="State" showSearch={{ optionFilterProp: 'label' }} options={STATES.map((s) => ({ value: s, label: s }))} /></Form.Item></div>
              <div className="vv-row"><Form.Item name="atHome" valuePropName="checked" noStyle><Checkbox>At home</Checkbox></Form.Item><Button size="small" htmlType="submit" disabled={busy}>Confirm location</Button></div>
            </Form>
          ) : <span>Not confirmed</span>}
        </Check>
      )}
      {away && (
        <Check done={Boolean(c.callback)} title="Callback number">
          {c.callback ? <><span>{formatPhone(c.callback.phone)}</span>{by(c.callback)}</> : may ? (
            <Form layout="vertical" requiredMark={false} size="small" initialValues={{ phone: formatPhone(v.member?.call.phone ?? '') }} onFinish={(x: { phone: string }) => void save({ callback: { phone: x.phone, confirmed: true } })}>
              <div className="vv-row"><Form.Item name="phone" rules={neededText('Phone number')} noStyle><Input className="vv-phone" maxLength={40} inputMode="tel" aria-label="Phone number" placeholder="Phone number" /></Form.Item><Button size="small" htmlType="submit" disabled={busy}>Confirm number</Button></div>
              {(v.member?.call.notes.length ?? 0) > 0 && <small className="vv-call l-strong l-nowrap"><b>{v.member!.call.notes.join(', ')}</b></small>}
            </Form>
          ) : <span>Not confirmed</span>}
        </Check>
      )}
      {later && identity}
    </ul>
  );
}

/** The member says yes or no aloud, a second person hears it, and staff write down exactly that on the agency's own form. */
export function SpokenConsent({ v, member, set, onClose, after, why }: Pick<Tools, 'v' | 'set'> & { member: { id: string; name: string }; /** What waits for this consent, when it was not opened by its own button. */ why?: string; onClose: () => void; /** Called when the member agreed to this visit's kind. */ after?: () => void }) {
  const { meta, personName } = useMeta(); const others = useMemo(() => meta.people.filter((p) => p.id !== meta.user.id).map((p) => p.id), [meta]);
  const type = v.checks.consent.type; const forms = useForms(); const form = forms.data?.forms.find((f) => f.active && !f.state && (f.consent_type === type || f.questions.some((q) => q.consent_type === type))); const [lang, setLang] = useState<'english' | 'spanish'>(v.member?.language === 'spanish' ? 'spanish' : 'english');
  const answers = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
  const save = async (x: Record<string, unknown>) => {
    const next = await act<VisitView>('record_spoken_telehealth_consent', { visit_id: v.id, member_id: member.id, agrees_video: x.video === 'yes', agrees_audio: x.audio === 'yes', witness: personName(x.witness as string), script_read: x.script === true, note: (x.note as string | undefined)?.trim() || null });
    set(next); if (x[type === 'telehealth_audio' ? 'audio' : 'video'] === 'yes') after?.();
  };
  return (
    <Ask title="Record verbal consent" ok="Record consent" wide onClose={onClose} onOk={save}>
      {why && <p>{why}</p>}
      <p>{member.name} answers aloud, with a second person listening as a witness.</p>
      {form ? <Script formKey={form.key} lang={lang} onLang={setLang} /> : forms.data && <Alert className="ss-gap-bottom" type="warning" showIcon title="No active consent form covers telehealth." action={<Link to="/admin/consent-forms">Consent forms</Link>} />}
      <Form.Item name="script" valuePropName="checked" rules={[{ validator: (_, x) => (x ? Promise.resolve() : Promise.reject(new Error('Read the script aloud first.'))) }]}><Checkbox>I read this script aloud</Checkbox></Form.Item>
      <Form.Item name="video" label="Agrees to video visits" rules={needed('An answer')}><Choose options={answers} label="Agrees to video visits" /></Form.Item>
      <Form.Item name="audio" label="Agrees to phone visits" rules={needed('An answer')}><Choose options={answers} label="Agrees to phone visits" /></Form.Item>
      <Form.Item name="witness" label="Witness" rules={needed('Witness')}><UserInput only={others} placeholder="Search staff" /></Form.Item>
      <Form.Item name="note" label="Comments (optional)"><Input.TextArea maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item>
    </Ask>
  );
}
function Script({ formKey, lang, onLang }: { formKey: string; lang: 'english' | 'spanish'; onLang: (l: 'english' | 'spanish') => void }) {
  const q = useForm1(formKey); const f = q.data?.form; const words = useMemo(() => { if (!f) return []; const text = (key: string, en: string) => (lang === 'spanish' ? f.wording.spanish.texts[key] : f.wording.english.texts[key]) || (lang === 'spanish' ? null : en); const pick = f.entries.filter((e) => e.key === 'verbal_script'); return (pick.length ? pick : f.entries.filter((e) => e.key === 'summary' || e.key.startsWith('question_'))).map((e) => text(e.key, e.text)); }, [f, lang]);
  const { can } = useMeta();
  if (!f) return null;
  // A script with an open blank is never shown: it would be read out as it stands.
  const open = q.data!.blanks[lang];
  if (open.length) return <div className="vv-script"><header><b>Consent script</b></header><p>{f.name} isn’t finished, so it can’t be used yet. Still to fill in: {open.map((b) => b.label).join(', ')}.</p><p>{can('setup.customize') ? <Link to={`/admin/consent-forms/${formKey}?fill=${lang}`}>Fill in blanks</Link> : 'An administrator fills them in under Admin, Consent forms.'}</p></div>;
  return <div className="vv-script"><header><b>Consent script</b><Radio.Group size="small" optionType="button" value={lang} onChange={(e) => onLang(e.target.value as 'english')} options={[{ value: 'english', label: 'English' }, { value: 'spanish', label: 'Spanish' }]} /></header>{words.some(Boolean) ? words.filter(Boolean).map((w) => <p key={w} lang={lang === 'spanish' ? 'es' : 'en'}>{w}</p>) : <p>{lang === 'spanish' ? 'This form has no Spanish version. Use an interpreter.' : 'This form has no consent script.'}</p>}</div>;
}

/** The member has not agreed to this kind of visit yet. Staff take the answer first, or start and ask at once. */
export function ConsentFirst({ v, onClose, onSpoken, again, askLater }: Pick<Tools, 'v'> & { onClose: () => void; onSpoken: (m: { id: string; name: string }) => void; /** Goes on without the answer: it is asked at the start. */ again: () => Promise<void>; askLater: string }) {
  const { can } = useMeta(); const missing = v.checks.consent.missing; const spoken = can('consent.create') && can('signature_request.create');
  return (
    <Ask title={`Consent to ${kindWord(v)} visits is missing`} ok={askLater} wide onClose={onClose} onOk={again}>
      <p>{missing.map((m) => m.name).join(', ') || 'The member'} {missing.length > 1 ? 'have' : 'has'} not agreed to {kindWord(v)} visits. Ask before care begins: without consent, the visit can’t be completed.</p>
      <ul className="vv-plain">{missing.map((m) => <li key={m.id} className="vv-choice"><span><b>{m.name}</b> {m.waiting ? 'Pending signature' : 'Not on file'}</span><span className="vv-row">{!m.waiting && <SendConsentButton memberId={m.id} preset={v.checks.consent.type} size="small" label="Send consent" />}{spoken && <Button data-saves size="small" onClick={() => { onClose(); onSpoken(m); }}>Record verbal consent</Button>}</span></li>)}</ul>
    </Ask>
  );
}
