// The member's own details: name to use, phone, email, addresses and emergency contact. Precedent: MyChart's Personal Information.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { formatPhone } from '../lib/format';
import { papi, type Choice, type Profile } from './api';
import { longDate, usePortal } from './context';
import { Loading, Trouble } from './pages';
import { BackLink, Card } from './parts';
import { say } from './say';

const HOME = ['street', 'unit', 'city', 'state', 'zip'] as const;
const STATES = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'].map((s) => ({ value: s, label: s }));

/** The server's own checks (modules/portal/profile.ts), so that each wrong field is marked at once. */
const phoneRule = (message: string) => ({ validator: (_: unknown, value?: string) => (!value?.trim() || value.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length === 10 ? Promise.resolve() : Promise.reject(new Error(message))) });

function Address({ prefix = '' }: { prefix?: string }) {
  const { t } = usePortal(); const kind = prefix ? 'shipping' : 'home';
  return (
    <>
      <div className="pt-fields"><Form.Item name={`${prefix}street`} label={t.street} className="is-wide"><Input maxLength={120} autoComplete={`${kind === 'home' ? '' : `${kind} `}address-line1`} /></Form.Item><Form.Item name={`${prefix}unit`} label={t.unit}><Input maxLength={40} autoComplete={`${kind === 'home' ? '' : `${kind} `}address-line2`} /></Form.Item></div>
      <div className="pt-fields"><Form.Item name={`${prefix}city`} label={t.city} className="is-wide"><Input maxLength={80} autoComplete={`${kind === 'home' ? '' : `${kind} `}address-level2`} /></Form.Item><Form.Item name={`${prefix}state`} label={t.state}><Select allowClear showSearch options={STATES} /></Form.Item><Form.Item name={`${prefix}zip`} label={t.zip} rules={[{ pattern: /^\s*\d{5}(-\d{4})?\s*$/, message: t.zipBad }]}><Input maxLength={10} inputMode="numeric" autoComplete={`${kind === 'home' ? '' : `${kind} `}postal-code`} /></Form.Item></div>
    </>
  );
}

export function ProfilePage() {
  const { t, lang } = usePortal(); const { message } = App.useApp(); const navigate = useNavigate(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['portal-profile'], queryFn: () => papi<Profile>('/api/portal/profile'), refetchOnWindowFocus: false, gcTime: 0 }); const p = q.data;
  const same = Form.useWatch('same', form) as boolean | undefined;
  if (q.isLoading) return <Loading />;
  if (!p) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  const named = (list: Choice[], words: Record<string, string>) => list.map((o) => ({ value: o.value, label: (o.own ? null : words[o.value]) ?? o.label }));
  const save = async ({ same: isSame, emergency, ...values }: Record<string, unknown> & { emergency: { first_name?: string; last_name?: string; relationship?: string; phone?: string } }) => {
    // An emergency contact that was begun needs its name and number: the empty boxes are marked where they stand, not told at the top of a long page.
    const lacks = emergency.first_name || emergency.last_name || emergency.phone ? (['first_name', 'last_name', 'phone'] as const).filter((k) => !emergency[k]?.trim()) : [];
    if (lacks.length) { form.setFields(lacks.map((k) => ({ name: ['emergency', k], errors: [t.required] }))); form.scrollToField(['emergency', lacks[0]!], { block: 'center' }); return; }
    setBusy(true); setProblem(null);
    const body: Record<string, unknown> = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v ?? null]));
    if (isSame) for (const k of HOME) body[`mailing_${k}`] = null;
    if (emergency.first_name || emergency.last_name || emergency.phone) body.emergency = { first_name: emergency.first_name ?? '', last_name: emergency.last_name ?? '', relationship: emergency.relationship ?? null, phone: emergency.phone ?? '' };
    try { await papi('/api/portal/profile', { method: 'PUT', json: body }); void message.success(t.detailsSaved); void navigate('/my/settings'); }
    catch (e) { setProblem(say(e, t)); window.scrollTo({ top: 0 }); } finally { setBusy(false); }
  };
  return (
    <>
      <BackLink to="/my/settings" label={t.backSettings} />
      <h1 className="pt-hello">{t.profile}</h1>
      {problem && <Alert type="error" showIcon title={problem} role="alert" />}
      {p.checking.length > 0 && <Alert type="info" showIcon title={t.weCheck} />}
      {p.checking.length === 0 && p.declined && <Alert type="warning" showIcon title={t.notChanged(p.declined)} />}
      <Form form={form} layout="vertical" size="large" requiredMark={false} onFinish={(v) => void save(v)} className="pt-form"
        initialValues={{ ...p, phone: p.phone ? formatPhone(p.phone) : null, emergency: p.emergency ? { ...p.emergency, phone: p.emergency.phone ? formatPhone(p.emergency.phone) : null } : {}, same: !p.address_private && !p.mailing_street }}>
        <Card>
          <p><strong>{t.legalName}:</strong> {p.name}<br /><strong>{t.dob}:</strong> {longDate(p.date_of_birth, lang)}</p><p className="pt-quiet">{t.nameChange}</p>
          <Form.Item name="preferred_name" label={t.preferredName}><Input maxLength={80} autoComplete="nickname" /></Form.Item>
          <Form.Item name="pronouns" label={t.pronouns}><Select allowClear options={named(p.choices.pronouns, t.pronounNames)} /></Form.Item>
          <Form.Item name="phone" label={t.phoneNumber} rules={[phoneRule(t.phoneBad)]}><Input maxLength={30} inputMode="tel" autoComplete="tel" /></Form.Item>
          <Form.Item name="email" label={t.email} rules={[{ type: 'email', message: t.emailBad }]}><Input maxLength={200} inputMode="email" autoComplete="email" /></Form.Item>
        </Card>
        {p.address_private ? <><Card title={t.homeAddress}><p className="pt-quiet">{t.addressPrivate}</p></Card><Card title={t.mailingAddress}><Address prefix="mailing_" /></Card></> : <>
          <Card title={t.homeAddress}><Address /></Card>
          <Card title={t.mailingAddress}><Form.Item name="same" valuePropName="checked"><Checkbox>{t.sameAddress}</Checkbox></Form.Item>{!(same ?? !p.mailing_street) && <Address prefix="mailing_" />}</Card>
        </>}
        <Card title={t.emergencyContact}>
          <div className="pt-fields"><Form.Item name={['emergency', 'first_name']} label={t.firstName} className="is-half"><Input maxLength={80} autoComplete="off" /></Form.Item><Form.Item name={['emergency', 'last_name']} label={t.lastName} className="is-half"><Input maxLength={80} autoComplete="off" /></Form.Item></div>
          <Form.Item name={['emergency', 'relationship']} label={t.relationship}><Select allowClear options={named(p.choices.relationships, t.relationshipNames)} /></Form.Item>
          <Form.Item name={['emergency', 'phone']} label={t.phoneNumber} rules={[phoneRule(t.phoneBad)]}><Input maxLength={30} inputMode="tel" autoComplete="off" /></Form.Item>
        </Card>
        <div className="pt-actions"><Button type="primary" htmlType="submit" size="large" loading={busy}>{t.save}</Button><Button size="large" onClick={() => navigate('/my/settings')}>{t.cancel}</Button></div>
      </Form>
    </>
  );
}
