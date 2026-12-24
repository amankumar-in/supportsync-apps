// Agency profile: the facts of the agency, its logo and color, the head of its paper, and beside them what they look like before they are saved.
// Precedent: Salesforce Setup, "Company Information"; the letterhead of Docusign; the contrast check of the Material theme builder.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { agencyToday, DATE_PATTERN, NUMBER_LOOKS, type Region } from '../../lib/format';
import { App, Button, Checkbox, ColorPicker, ConfigProvider, Form, Input, Segmented, Select, Skeleton, Upload } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import '../../styles/setup.css';
import { BRAND_CHOICES, buildTheme } from '../../theme';
import { Icon } from '../../ui/Icon';
import { Columns, Head, Notice, Page, Section, Side, Status } from '../../ui/Page';
import { PdfPages } from '../documents/PdfPages';
import { PaperAddresses } from './PlaceLetterhead';
import { EmailSheet } from '../messaging/EmailSheet';

interface Place { street?: string; unit?: string; city?: string; state?: string; zip?: string }
interface Profile { name: string; legal_name: string | null; npi: string | null; tax_id: string | null; timezone: string; phone: string | null; fax: string | null; website: string | null; address: Place | null; mailing: Place | null; app_name: string | null; logo_url: string | null; color: string; logo_named: boolean; print_logo: boolean; print_line: string | null; print_footer: string | null; second_color: string | null; icon_url: string | null; sign_in_url: string | null; email_header: string | null; date_format: Region['date_format']; number_format: Region['number_format']; time_format: Region['time_format'] }
interface Data { version: number; profile: Profile; logo_on_paper: boolean; print_line: string; sender: string; sign_in: string; member_site: string }
interface Check { color: string; ratio: number; passes: boolean; nearest: string; needed: number }
type Values = Profile & { other_mailing: boolean };

const ZONES: Array<[string, string]> = [['America/Los_Angeles', 'Pacific Time'], ['America/Denver', 'Mountain Time'], ['America/Phoenix', 'Mountain Time, Arizona'], ['America/Chicago', 'Central Time'], ['America/New_York', 'Eastern Time'], ['America/Anchorage', 'Alaska Time'], ['Pacific/Honolulu', 'Hawaii Time']];
/** What is sent: an address that is switched off is empty. */
const sent = ({ other_mailing, ...v }: Values) => ({ ...v, mailing: other_mailing ? v.mailing : null });
const failed = (e: unknown) => (e instanceof Error ? e.message : 'Could not save.');

export function AgencySetup() {
  const q = useQuery({ queryKey: ['agency-profile'], queryFn: () => act<Data>('get_agency_profile', {}), staleTime: 0, gcTime: 0 });
  if (q.error) return <Page><Head title="Agency profile" tab="Agency profile" /><Notice of={[{ tone: 'bad', title: failed(q.error) }]} /></Page>;
  if (!q.data) return <Page><Head title="Agency profile" tab="Agency profile" /><Skeleton active /></Page>;
  return <Profile key={q.data.version} data={q.data} reload={() => q.refetch()} />;
}

function Profile({ data, reload }: { data: Data; reload: () => Promise<unknown> }) {
  const { message, modal } = App.useApp(); const { refresh, picklist } = useMeta(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const first = useMemo<Values>(() => ({ ...data.profile, other_mailing: Boolean(data.profile.mailing) }), [data.profile]);
  const values = { ...first, ...(Form.useWatch([], form) ?? {}) } as Values; const { color, logo_url: logo, other_mailing: other } = values;
  const states = (picklist('us_state')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const check = useQuery({ queryKey: ['brand-color', color], queryFn: () => act<Check>('check_brand_color', { color }), staleTime: Infinity, placeholderData: keepPreviousData, enabled: /^#[0-9a-f]{6}$/i.test(color ?? '') });
  useEffect(() => { if (!dirty) return undefined; const ask = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', ask); return () => window.removeEventListener('beforeunload', ask); }, [dirty]);

  const put = (patch: Partial<Values>) => { form.setFieldsValue(patch as never); setDirty(true); };
  const picture = async (key: 'icon_url' | 'sign_in_url', file: File) => { setLoading(true); try { const body = new FormData(); body.append('file', file); const done = await api<{ url: string }>(`/api/setup/agency/logo?use=${key === 'icon_url' ? 'icon' : 'sign_in'}`, { method: 'POST', body }); put({ [key]: done.url }); form.setFields([{ name: key, errors: [] }]); } catch (e) { form.setFields([{ name: key, errors: [failed(e)] }]); } finally { setLoading(false); } };
  const upload = async (file: File) => { setLoading(true); setProblem(null); try { const body = new FormData(); body.append('file', file); const done = await api<{ url: string }>('/api/setup/agency/logo', { method: 'POST', body }); put({ logo_url: done.url, print_logo: true }); form.setFields([{ name: 'logo_url', errors: [] }]); } catch (e) { form.setFields([{ name: 'logo_url', errors: [failed(e)] }]); } finally { setLoading(false); } };
  const save = async (v: Values) => {
    setBusy(true); setProblem(null);
    try { await act('save_agency_profile', { version: data.version, profile: sent({ ...first, ...v }) }); setDirty(false); await Promise.all([refresh(), reload()]); message.success('Agency profile saved'); }
    catch (e) {
      const at = e instanceof ApiError ? e.fields.map((f) => ({ name: f.path.replace(/^profile\./, '').split('.'), message: f.message })) : [];
      if (at.length) { form.setFields(at.map((f) => ({ name: f.name as never, errors: [f.message] }))); form.scrollToField(at[0]!.name as never, { block: 'center' }); } else setProblem(failed(e));
    } finally { setBusy(false); }
  };
  const submit = (v: Values) => { if (v.timezone === data.profile.timezone) { void save(v); return; } modal.confirm({ title: `Change the time zone to ${ZONES.find(([z]) => z === v.timezone)?.[1] ?? v.timezone}?`, content: 'Every booked appointment is shown at its time in the new zone, and due dates follow the new day.', okText: 'Change time zone', onOk: () => save(v) }); };
  const place = (key: 'address' | 'mailing', needed: boolean) => { const rule = (what: string) => (needed ? [{ required: true, message: `${what} is required.` }] : []); return <>
    <div className="fs-two"><Form.Item name={[key, 'street']} label="Street" rules={rule('Street')}><Input maxLength={200} /></Form.Item><Form.Item name={[key, 'unit']} label="Suite or unit"><Input maxLength={60} /></Form.Item></div>
    <div className="fs-three"><Form.Item name={[key, 'city']} label="City" rules={rule('City')}><Input maxLength={80} /></Form.Item><Form.Item name={[key, 'state']} label="State" rules={rule('State')}><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={states} placeholder="CA" /></Form.Item><Form.Item name={[key, 'zip']} label="ZIP code" rules={[...rule('ZIP code'), { pattern: /^\d{5}(-\d{4})?$/, message: 'Enter a 5-digit or 9-digit ZIP code.' }]}><Input maxLength={10} inputMode="numeric" /></Form.Item></div>
  </>; };

  return <Page className="ap">
    <Head title="Agency profile" tab="Agency profile" actions={<><Link to="/setup/history?kind=agency"><Button>History</Button></Link>{dirty && <Button onClick={() => { form.resetFields(); setDirty(false); setProblem(null); }}>Discard changes</Button>}<Button type="primary" loading={busy} disabled={!dirty} onClick={() => form.submit()}>Save profile</Button></>} />
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Form form={form} layout="vertical" initialValues={first} onValuesChange={() => setDirty(true)} onFinish={(v) => submit(v as Values)} scrollToFirstError={{ block: 'center' }}>
      <Columns side={<Preview values={sent(values)} data={data} />}>
        <Section title="Organization">
          <div className="fs-two"><Form.Item name="name" label="Agency name" rules={[{ required: true, whitespace: true, message: 'Agency name is required.' }]}><Input maxLength={120} /></Form.Item><Form.Item name="legal_name" label="Legal name"><Input maxLength={200} /></Form.Item></div>
          <div className="fs-three"><Form.Item name="npi" label="Organization NPI" rules={[{ pattern: /^\d{10}$/, message: 'Enter the 10 digits of the NPI.' }]}><Input maxLength={10} inputMode="numeric" /></Form.Item><Form.Item name="tax_id" label="Tax ID (EIN)" normalize={(v: string) => v?.replace(/[\s-]/g, '')} rules={[{ pattern: /^\d{9}$/, message: 'Enter the 9 digits of the tax ID.' }]}><Input maxLength={11} inputMode="numeric" /></Form.Item><Form.Item name="timezone" label="Time zone" rules={[{ required: true, message: 'Time zone is required.' }]}><Select options={ZONES.map(([value, label]) => ({ value, label }))} /></Form.Item></div>
        </Section>
        <Section title="Contact">
          <div className="fs-three"><Form.Item name="phone" label="Phone"><Input maxLength={30} inputMode="tel" /></Form.Item><Form.Item name="fax" label="Fax"><Input maxLength={30} inputMode="tel" /></Form.Item><Form.Item name="website" label="Website"><Input maxLength={200} inputMode="url" /></Form.Item></div>
          {place('address', false)}
          <Form.Item name="other_mailing" valuePropName="checked"><Checkbox>Different mailing address</Checkbox></Form.Item>
          {other && place('mailing', true)}
        </Section>
        <Section title="Dates and numbers">
          <p className="ap-note">For staff who have not chosen their own under Settings.</p>
          <div className="fs-three"><Form.Item name="date_format" label="Date format"><Select options={(Object.keys(DATE_PATTERN) as Array<keyof typeof DATE_PATTERN>).map((value) => ({ value, label: dayjs(agencyToday()).format(DATE_PATTERN[value]) }))} /></Form.Item><Form.Item name="number_format" label="Number format"><Select options={NUMBER_LOOKS} /></Form.Item><Form.Item name="time_format" label="Time format"><Select options={[{ value: '12h', label: '1:00 PM' }, { value: '24h', label: '13:00' }]} /></Form.Item></div>
        </Section>
        <Section title="Logo and color">
          <Form.Item name="logo_url" label="Logo" extra="PNG, JPG or WebP, up to 5 MB. A transparent PNG looks best.">
            <div className="ap-logo">{logo && <span className="ss-own-logo"><img src={logo} alt={values.name} /></span>}<Upload accept=".png,.jpg,.jpeg,.webp" showUploadList={false} disabled={loading} beforeUpload={(f) => { void upload(f as unknown as File); return false; }}><Button loading={loading}>{logo ? 'Replace logo' : 'Upload logo'}</Button></Upload>{logo && <Button type="text" onClick={() => put({ logo_url: null })}>Remove</Button>}</div>
          </Form.Item>
          <Form.Item name="logo_named" valuePropName="checked" hidden={!logo}><Checkbox>The logo shows our name</Checkbox></Form.Item>
          <Form.Item name="color" label="Brand color" required getValueFromEvent={(c: { toHexString: () => string }) => c.toHexString().slice(0, 7)}><ColorPicker showText disabledAlpha format="hex" disabledFormat presets={[{ label: 'Easy to read', colors: BRAND_CHOICES }]} /></Form.Item>
          {check.data && <div className="ap-check" role="status">{check.data.passes ? <><Status tone="good">Easy to read</Status><span>Contrast {check.data.ratio} to 1</span></> : <><Status tone="bad">Hard to read</Status><span>Contrast {check.data.ratio} to 1, needed {check.data.needed} to 1</span><Button size="small" onClick={() => { put({ color: check.data!.nearest }); form.setFields([{ name: 'color', errors: [] }]); }}>Use {check.data.nearest}</Button></>}</div>}
          {check.data?.passes !== false && <div className="ap-looks">{[false, true].map((dark) => <ConfigProvider key={String(dark)} theme={{ ...buildTheme(color, dark, false), cssVar: { key: dark ? 'ap-dark' : 'ap-light' } }}><div className={dark ? 'ap-dark' : 'ap-light'}><Button type="primary" tabIndex={-1}>Save note</Button><Button type="link" tabIndex={-1}>View member</Button><small>{dark ? 'Dark' : 'Light'}</small></div></ConfigProvider>)}</div>}
          <Form.Item name="second_color" label="Second color" extra="For the lines under the name on letters and emails." getValueFromEvent={(c: { toHexString: () => string; cleared?: unknown }) => (c.cleared ? null : c.toHexString().slice(0, 7))}><ColorPicker showText allowClear disabledAlpha format="hex" disabledFormat /></Form.Item>
          <Form.Item name="icon_url" label="Browser icon" extra="A square PNG, JPG or WebP, best at 180 by 180 pixels or more."><Picture url={values.icon_url} what="icon" busy={loading} onFile={(f) => void picture('icon_url', f)} onRemove={() => put({ icon_url: null })} /></Form.Item>
          <Form.Item name="sign_in_url" label="Sign-in picture" extra="At least 800 by 600 pixels. The edges are cut to fit the screen."><Picture url={values.sign_in_url} what="picture" busy={loading} onFile={(f) => void picture('sign_in_url', f)} onRemove={() => put({ sign_in_url: null })} /></Form.Item>
          <Form.Item name="app_name" label="Name in the menu"><Input maxLength={40} placeholder={logo ? undefined : 'SupportSync'} /></Form.Item>
        </Section>
        <Section title="Letterhead">
          <Form.Item name="print_logo" valuePropName="checked" hidden={!logo}><Checkbox>Print the logo</Checkbox></Form.Item>
          {logo && !logo.startsWith('/api/public/brand/') && <p className="ap-note">This logo is a link. Upload it as a file to print it on letters.</p>}
          <Form.Item name="print_line" label="Line under the name"><Input maxLength={200} placeholder={data.print_line || 'Address, phone and fax'} /></Form.Item>
          <Form.Item name="print_footer" label="Footer"><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} showCount /></Form.Item>
        </Section>
        <PaperAddresses />
        <Section title="Emails" extra={<Link to="/setup/messaging?tab=rules">Notice under every email</Link>}>
          <Form.Item name="email_header" label="Line under the name"><Input maxLength={120} /></Form.Item>
        </Section>
        <Section title="Web pages">
          <Address name="Staff sign-in" url={data.sign_in} /><Address name="Member website" url={data.member_site} />
        </Section>
      </Columns>
    </Form>
  </Page>;
}

/** One uploaded picture with its two buttons. */
const Picture = ({ url, what, busy, onFile, onRemove }: { url: string | null; what: string; busy: boolean; onFile: (f: File) => void; onRemove: () => void }) => <div className="ap-logo">{url && <img src={url} alt="" />}
  <Upload accept=".png,.jpg,.jpeg,.webp" showUploadList={false} disabled={busy} beforeUpload={(f) => { onFile(f as unknown as File); return false; }}><Button loading={busy}>{url ? `Replace ${what}` : `Upload ${what}`}</Button></Upload>{url && <Button type="text" onClick={onRemove}>Remove</Button>}</div>;

const Address = ({ name, url }: { name: string; url: string }) => { const { message } = App.useApp(); return <div className="ap-address"><span>{name}</span><a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, '')}</a><Button type="text" icon={<Icon name="copy" />} aria-label={`Copy the ${name.toLowerCase()} address`} onClick={() => void navigator.clipboard.writeText(url).then(() => message.success('Address copied'))} /></div>; };

/** A real letter and a real email made by the server from what is typed now. */
function Preview({ values, data }: { values: Omit<Values, 'other_mailing'>; data: Data }) {
  const [kind, setKind] = useState<'letter' | 'email'>('letter'); const text = JSON.stringify(values); const [still, setStill] = useState(text); useEffect(() => { const t = setTimeout(() => setStill(text), 600); return () => clearTimeout(t); }, [text]);
  const letter = useQuery({ queryKey: ['agency-letter', still], enabled: kind === 'letter', retry: false, placeholderData: keepPreviousData, queryFn: async () => Uint8Array.from(atob((await act<{ pdf: string }>('preview_agency_letter', { profile: JSON.parse(still) })).pdf), (c) => c.charCodeAt(0)).buffer });
  const email = useQuery({ queryKey: ['agency-email', still], enabled: kind === 'email', retry: false, placeholderData: keepPreviousData, queryFn: () => act<{ from: string; subject: string; html: string }>('preview_agency_email', { profile: JSON.parse(still) }) }); const q = kind === 'letter' ? letter : email;
  return <Side title="Preview" extra={<Segmented size="small" value={kind} onChange={(v) => setKind(v as 'letter' | 'email')} options={[{ value: 'letter', label: 'Letter' }, { value: 'email', label: 'Email' }]} />}>
    <div className="ap-preview">{q.error ? <p className="ap-note">{failed(q.error)}</p> : kind === 'letter' ? <PdfPages data={letter.data ?? null} pageLabel={() => 'Sample letter'} /> : email.data && <><p className="ap-from"><b>{email.data.from}</b><span>{email.data.subject}</span></p><EmailSheet html={email.data.html} />{data.sender !== values.name && data.sender !== data.profile.name && <p className="ap-note">Emails go out as “{data.sender}”, so they carry no logo and no address. <Link to="/setup/messaging">Change the sender name</Link></p>}</>}</div>
  </Side>;
}
