// The agency's rules for texts and email. Precedent: the compliance settings of a business texting console (quiet hours, limits, consent, opt-out), one form with one Save.
import { Alert, Button, Checkbox, Form, Input, InputNumber } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { formatPhone } from '../../../lib/format';
import { ApiError } from '../../../lib/api';
import { PicklistInput } from '../../../platform/FieldInput';
import { TimePicker } from '../../../platform/pickers';
import { Choose } from '../../../ui/Choose';
import { Notice, Section, Status } from '../../../ui/Page';
import { errorText, type Settings } from '../data';
import { saveSettings, type SettingsData } from './data';

type Values = Omit<Settings, 'quietStart' | 'quietEnd' | 'officeHours'> & { quietStart: Dayjs | null; quietEnd: Dayjs | null };
const time = (t: string | null) => (t ? dayjs(`2000-01-01T${t.padStart(5, '0')}`) : null);
const Time = ({ label, ...rest }: { label: string; value?: Dayjs | null; onChange?: (d: Dayjs | null) => void }) => <TimePicker {...rest} aria-label={label} use12Hours format="h:mm A" minuteStep={15} needConfirm={false} />;

/** A name that says what kind of care is given tells that to whoever sees the phone (COMM-148). */
const namesService = (name: unknown) => /recovery|mental|behavio|housing|homeless|substance|addiction|rehab|counsel|psych|detox|sober|hiv|shelter/i.test(String(name ?? ''));
export function SendingRules({ data, onSaved, said }: { data: SettingsData; onSaved: () => Promise<unknown>; said: (text: string) => void }) {
  const [form] = Form.useForm<Values>(); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const s = data.settings;
  const start = { ...s, quietStart: time(s.quietStart), quietEnd: time(s.quietEnd), helpPhone: s.helpPhone ? formatPhone(s.helpPhone) : s.helpPhone }; const unsure = !s.capsConfirmed && <Status tone="warn">Not confirmed</Status>;
  const save = async (v: Values) => {
    setBusy(true); setProblem(null); const empty = (x: string | null | undefined) => x?.trim() || null;
    const next: Partial<Settings> = { ...v, quietStart: v.quietStart?.format('HH:mm') ?? null, quietEnd: v.quietEnd?.format('HH:mm') ?? null, helpPhone: empty(v.helpPhone), discreetName: empty(v.discreetName), secureLink: empty(v.secureLink), inboundEmail: empty(v.inboundEmail), emailNotice: empty(v.emailNotice), languageNotice: empty(v.languageNotice) };
    // Only what was changed: a value that is shown because nothing is set must not become the agency's own.
    try { await saveSettings(Object.fromEntries(Object.entries(next).filter(([k, x]) => JSON.stringify(x ?? null) !== JSON.stringify(s[k as keyof Settings] ?? null)))); setDirty(false); said('Sending rules saved'); await onSaved(); }
    catch (e) { const known = e instanceof ApiError ? e.fields.filter((f) => f.path in v) : []; if (known.length) { form.setFields(known.map((f) => ({ name: f.path as keyof Values, errors: [f.message] }))); form.scrollToField(known[0]!.path); } else setProblem(errorText(e, 'The rules could not be saved.')); } finally { setBusy(false); }
  };
  return (
    <Form form={form} layout="vertical" requiredMark="optional" disabled={!data.canManage} initialValues={start} onValuesChange={() => setDirty(true)} onFinish={(v) => void save(v)} scrollToFirstError className="msg-setup-form">
      <Notice of={[problem && { tone: 'bad', title: problem }, data.discreetMembers > 0 && !s.discreetName && { tone: 'warn', title: 'Add a name for discreet notifications', why: `${data.discreetMembers} ${data.discreetMembers === 1 ? 'member gets' : 'members get'} no texts until then, because every text has to say who sends it.` }]} />
      <Section title="Sender">
        {namesService(Form.useWatch('displayName', form)) && <Alert type="warning" showIcon className="ss-gap-bottom" title="This name may tell what kind of care you give. Use a general name." />}
        <Form.Item name="displayName" label="Agency name in texts" extra="The agency’s general name, never a service or program." rules={[{ required: true, whitespace: true, message: 'Agency name in texts is required.' }]}><Input maxLength={40} /></Form.Item>
        <Form.Item name="inboundEmail" label="Email address" rules={[{ type: 'email', message: 'Enter an email address such as care@example.org.' }]}><Input maxLength={120} placeholder="care@example.org" /></Form.Item>
        <div className="msg-pair"><Form.Item name="helpPhone" label="Phone number for help"><Input maxLength={30} inputMode="tel" placeholder="(805) 555-0100" /></Form.Item><Form.Item name="secureLink" label="Link to secure messages" extra="If blank, your member website is used." rules={[{ type: 'url', message: 'Enter a link that starts with https://.' }]}><Input maxLength={300} placeholder="https://" /></Form.Item></div>
        <Form.Item name="discreetName" label="Name in discreet notifications" extra="A name that does not say what your agency does, such as its initials."><Input maxLength={30} /></Form.Item>
      </Section>
      <Section title="Always on">
        <p className="msg-quiet">No setting, template, rule or role can switch these off.</p>
        <ul className="msg-quiet">
          <li>Wording levels and approved templates</li><li>The checks before every message</li><li>Stop and other opt-out replies</li><li>Quiet hours</li>
          <li>Limits on texts sent without a written agreement</li><li>No health details in notifications</li><li>The most careful wording for sensitive matters</li>
        </ul>
      </Section>
      <Section title="Quiet hours and limits" extra={unsure}>
        <Form.Item label="No texts between" extra="In the person’s time zone. Quiet hours on their record come first."><div className="msg-inline"><Form.Item name="quietStart" noStyle><Time label="Quiet hours start" /></Form.Item><span>and</span><Form.Item name="quietEnd" noStyle dependencies={['quietStart']} rules={[({ getFieldValue }) => ({ validator: (_, end) => (Boolean(end) === Boolean(getFieldValue('quietStart')) ? Promise.resolve() : Promise.reject(new Error('Enter both times, or neither.'))) })]}><Time label="Quiet hours end" /></Form.Item></div></Form.Item>
        <div className="msg-pair"><Form.Item name="capPerDay" label="Texts to one number in a day"><InputNumber min={0} max={50} precision={0} placeholder="No limit" /></Form.Item><Form.Item name="capPerWeek" label="Texts to one number in a week"><InputNumber min={0} max={200} precision={0} placeholder="No limit" /></Form.Item></div>
        <p className="msg-quiet">Without a written agreement the federal limits always hold: 1 text a day, 3 a week, under 160 characters, nothing about bills.</p>
        <Form.Item name="maxSmsLength" label="Longest text" extra="In characters, with the agency name and the way to opt out."><InputNumber min={70} max={1600} precision={0} placeholder="No limit" /></Form.Item>
      </Section>
      <Section title="Agreement to texts" extra={unsure}>
        <Form.Item name="givenTopics" label="Allowed without a written agreement" extra="Only to a number that the person gave for their care. Everything else needs a written agreement."><Checkbox.Group className="msg-topics" options={data.topics.filter((t) => !t.always_written)} /></Form.Item>
        <Form.Item name="requireVerified" valuePropName="checked"><Checkbox>Only to numbers and addresses that were confirmed</Checkbox></Form.Item>
        <Form.Item name="startRestores" valuePropName="checked"><Checkbox>A reply of START turns texts on again after an opt-out</Checkbox></Form.Item>
        <Form.Item name="textDetails" label="Day, time and place of an appointment in a text" rules={[{ required: true, message: 'Choose who gets the details.' }]}><Choose options={[{ value: 'agreed', label: 'Members who agreed', note: 'After the warning that texts are not encrypted.' }, { value: 'all', label: 'Everyone', note: 'Not confirmed. Ask your counsel first.' }]} /></Form.Item>
        <Form.Item name="capsConfirmed" valuePropName="checked"><Checkbox>Counsel reviewed the quiet hours, the limits and the texts without a written agreement</Checkbox></Form.Item>
      </Section>
      <Section title="Wording">
        <Form.Item name="freeTextSms" valuePropName="checked" extra="A member gets them only after hearing that texts are not encrypted and still wanting them. Never from a sensitive conversation. Off: every text starts from an approved template."><Checkbox>Staff may write their own texts</Checkbox></Form.Item>
        <Form.Item name="defaultLanguage" label="Language when the person’s is not known" rules={[{ required: true, message: 'Language is required.' }]}><PicklistInput picklist="language" /></Form.Item>
        <Form.Item name="emailNotice" label="Notice under every email" extra="Have your counsel approve the words."><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
        <Form.Item name="languageNotice" label="Language help notice" extra="Under every email, on appointment and signing pages, and on the member website where people set up their account, read messages and give consent. Write it in each language your members read. Empty: none."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={1000} /></Form.Item>
      </Section>
      <Section title="Broadcasts">
        <Form.Item name="broadcastTo" label="May also go to" extra="Contacts and organizations can always be chosen."><Checkbox.Group options={[{ value: 'member', label: 'Members' }, { value: 'lead', label: 'Leads' }]} /></Form.Item>
      </Section>
      {data.canManage && <div className="msg-setup-save"><Button type="primary" htmlType="submit" loading={busy} disabled={!dirty}>Save</Button></div>}
    </Form>
  );
}
