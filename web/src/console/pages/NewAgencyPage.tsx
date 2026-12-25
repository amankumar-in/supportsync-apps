// A new agency in one form: who it is, what was sold, its first administrator and the health plans it starts with.
import { Alert, App, Button, Checkbox, Col, Form, Input, Radio, Result, Row, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useConsole, useOperator, useOptions, type ConsoleOptions } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import type { TenantRequest } from './RequestsPage';
import { PasskeysCard } from '../../modules/setup/PasskeysCard';
import { TwoStepCard } from '../../modules/setup/TwoStepCard';
import { DayInput } from '../DayInput';
import { Page, Section } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

const slugOf = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const ZONES = [['America/Los_Angeles', 'Pacific Time'], ['America/Phoenix', 'Mountain Time, Arizona'], ['America/Denver', 'Mountain Time'], ['America/Chicago', 'Central Time'], ['America/New_York', 'Eastern Time'], ['Pacific/Honolulu', 'Hawaii Time']].map(([value, label]) => ({ value: value!, label: label! }));
interface Made { id: string; name: string; inviteUrl: string | null; inviteCode: string | null; onboardingUrl: string | null; setup: { applied: number; skipped: Array<{ section: string; label: string; reason: string }> } | null }
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function CopyLink({ label, url }: { label: string; url: string }) {
  const { message } = App.useApp();
  return <div className="pc-link"><Typography.Text strong>{label}</Typography.Text><Space.Compact className="ss-full"><Input readOnly value={url} aria-label={label} /><Button icon={<Icon name="copy" />} onClick={() => { void navigator.clipboard.writeText(url); void message.success('Link copied'); }}>Copy</Button></Space.Compact></div>;
}

export function NewAgencyPage() {
  const options = useOptions();
  const [params] = useSearchParams();
  const requestId = params.get('request');
  const requests = useConsole<{ requests: TenantRequest[] }>(['requests'], '/api/console/requests', { enabled: Boolean(requestId) });
  const [made, setMade] = useState<Made | null>(null);
  if (made) {
    return (
      <Page>
        <Result status="success" title={`${made.name} is ready`} extra={<Space><Link to={`/console/agencies/${made.id}`}><Button type="primary">Open agency</Button></Link><Link to="/console/agencies"><Button>All agencies</Button></Link></Space>}>
          {made.setup && made.setup.skipped.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title="Not copied from the pack" description={made.setup.skipped.map((s) => <div key={s.section + s.label}>{s.label}: {s.reason}</div>)} />}
          {made.inviteUrl && <CopyLink label="Administrator invitation" url={made.inviteUrl} />}
          {made.inviteCode && <Alert type="info" showIcon className="ss-gap-bottom" title={<>Enrollment code: <strong className="ss-num">{made.inviteCode}</strong></>} description="Read it to the administrator by phone. It works once, for 72 hours, and is not shown again." />}
          {made.onboardingUrl && <CopyLink label="Onboarding link for the client" url={made.onboardingUrl} />}
        </Result>
      </Page>
    );
  }
  if (requestId && requests.isLoading) return <QueryState query={requests}>{() => null}</QueryState>;
  const request = requests.data?.requests.find((r) => r.id === requestId && r.status === 'open') ?? null;
  return <Page><PageHead title={request?.kind === 'demo' ? 'New demo agency' : 'New agency'} back={{ to: '/console/agencies', label: 'Agencies' }} subtitle={request ? `${request.opportunity_number ?? ''} ${request.opportunity_name ?? ''}`.trim() : undefined} /><QueryState query={options}>{(o) => <AgencyForm options={o} request={request} onMade={setMade} />}</QueryState></Page>;
}

/** The health plans and programs the won opportunity names, filled in for the Operator to check (CONS-018). */
const PROGRAM_KEYS: Record<string, string> = { ecm: 'ECM', community_supports: 'CS', chw: 'CHW', doula: 'DOULA', behavioral_health: 'MH_SCREENING', ccm: 'CCM', transitional_care: 'TCS', field_medicine: 'FIELD_MEDICINE' };
function orderedCells(custom: Record<string, unknown> | null | undefined, options: ConsoleOptions): Array<{ planId: string; program: string }> {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const plans = list(custom?.c_health_plans).map((id) => options.plans.find((o) => o.value === id.toUpperCase())?.value).filter((v): v is string => Boolean(v));
  const programs = list(custom?.c_programs).map((k) => PROGRAM_KEYS[k]).filter((k): k is string => Boolean(k) && options.programs.some((o) => o.value === k));
  return plans.flatMap((planId) => programs.map((program) => ({ planId, program })));
}

/** The plans of the sale and of the demo agency. A plan sold without a program named is a row that asks for the program. */
function startingCells(request: TenantRequest | null, options: ConsoleOptions): Array<{ planId: string; program?: string }> {
  const out: Array<{ planId: string; program?: string }> = [...orderedCells(request?.custom, options)];
  for (const c of request?.sale?.cells ?? []) if (!out.some((x) => x.planId === c.planId && x.program === c.program)) out.push(c);
  const sold = request?.custom?.c_health_plans;
  for (const id of Array.isArray(sold) ? sold.map((x) => String(x).toUpperCase()) : []) if (options.plans.some((o) => o.value === id) && !out.some((x) => x.planId === id)) out.push({ planId: id });
  return out;
}

/** A real agency is made only by an Operator who can go on working on it, so what is missing is said, and done, before the form is sent. */
function BeforeRealAgency() {
  const me = useOperator(true);
  const before = me.data?.beforeReal;
  if (!before || (!before.papers && !before.twoStep)) return null;
  return (
    <Section title="Needed before a real agency is created">
      {before.papers && <Alert type="warning" showIcon className="ss-gap-bottom" title={before.papers} description={before.ownPapers ? 'No other Operator can record it, so you record your own, with the papers attached.' : 'Another Operator records it for you.'} action={<Link to="/console/operators">Open Operators</Link>} />}
      {before.twoStep && <><Alert type="warning" showIcon className="ss-gap-bottom" title={before.twoStep} description="Once a real agency exists, the console opens only with a second step." />{me.data!.twoStep.passkeys && <PasskeysCard />}<TwoStepCard /><Button className="ss-gap-top" loading={me.isFetching} onClick={() => void me.refetch()}>Check again</Button></>}
    </Section>
  );
}

function AgencyForm({ options, request, onMade }: { options: ConsoleOptions; request: TenantRequest | null; onMade: (made: Made) => void }) {
  const [form] = Form.useForm();
  const [slugTouched, setSlugTouched] = useState(false);
  const { save, busy, problem } = useSave();
  const packs = useConsole<{ packs: Array<{ id: string; name: string; latest: number | null }> }>(['packs'], '/api/console/packs', { enabled: useOperator().data?.keys.includes('packs.manage') ?? false }).data?.packs ?? [];
  const kind = Form.useWatch('kind', form) as string | undefined;
  const production = kind === 'production';
  const before = useOperator().data?.beforeReal;
  const blocked = production && Boolean(before?.papers || before?.twoStep);
  const sale = request?.sale ?? null;
  const temporary = kind === 'demo' || kind === 'trial';
  const name = request?.organization ?? '';
  const demo = request?.kind === 'demo';
  const initial = {
    kind: request ? (demo ? 'demo' : 'production') : 'production', name: demo && name ? `${name} demo` : name, slug: slugOf(demo && name ? `${name} demo` : name), timezone: 'America/Los_Angeles', packageKey: options.packages.find((p) => p.active)?.key,
    adminName: request?.contact_name ?? '', adminEmail: request?.contact_email ?? '', endsOn: demo ? plusDays(request?.details.days ?? 14) : undefined, demoRecords: true, onboarding: true, cells: startingCells(request, options),
    legalName: sale?.legalName ?? '', npi: sale?.npi ?? '', orderReference: sale?.orderReference ?? '', baaReference: sale?.baaReference ?? '', baaSignedOn: sale?.baaSignedOn ?? '',
    packageFrom: sale?.termStart ?? '', packageTo: sale?.termEnd ?? '', targetOn: sale?.goLiveOn && sale.goLiveOn > plusDays(0) ? sale.goLiveOn : '',
  };
  const submit = async (v: Record<string, unknown>) => {
    const { adminName, adminEmail, ...rest } = v as { adminName?: string; adminEmail?: string };
    const body = { ...Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, x === '' ? null : x])), admin: adminName?.trim() || adminEmail?.trim() ? { name: adminName?.trim() ?? '', email: adminEmail?.trim() ?? '' } : null, demoRecords: !production && rest && (v.demoRecords as boolean) === true, onboarding: production && (v.onboarding as boolean) === true, requestId: request?.id ?? null, ...(temporary ? { packageTo: null } : {}) };
    const result = await save<Made>('/api/console/agencies', 'POST', body, 'Agency created');
    if (result) onMade(result); else window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const need = (message: string) => [{ required: true, message }];
  return (
    <>
    {production && <BeforeRealAgency />}
    <Form form={form} layout="vertical" initialValues={initial} onFinish={(v) => void submit(v)} scrollToFirstError className="pc-form"
      onValuesChange={(changed: { name?: string }) => { if (changed.name !== undefined && !slugTouched) form.setFieldValue('slug', slugOf(changed.name)); }}>
      <Problem error={problem} />
      <Section title="Agency" >
        <Form.Item name="kind" label="Type" required><Radio.Group optionType="button" options={options.kinds} /></Form.Item>
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="name" label="Agency name" rules={need('Agency name is required.')}><Input maxLength={120} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="slug" label="Web address name" rules={need('Web address name is required.')}><Input maxLength={60} onChange={() => setSlugTouched(true)} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="legalName" label="Legal name"><Input maxLength={200} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="npi" label="NPI"><Input maxLength={10} inputMode="numeric" /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="timezone" label="Time zone" required><Select options={ZONES} /></Form.Item></Col>
          {temporary && <Col xs={24} md={12}><Form.Item name="endsOn" label={kind === 'trial' ? 'Trial ends' : 'Demo ends'} rules={need(kind === 'trial' ? 'Trial ends is required.' : 'Demo ends is required.')}><DayInput /></Form.Item></Col>}
        </Row>
        {!production && <Form.Item name="demoRecords" valuePropName="checked" noStyle><Checkbox>Add fictional members, referrals and appointments</Checkbox></Form.Item>}
      </Section>
      <Section title="Package" >
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="packageKey" label="Package" rules={need('Package is required.')}><Select options={options.packages.filter((p) => p.active).map((p) => ({ value: p.key, label: p.name }))} /></Form.Item></Col>
          {packs.length > 0 && <Col xs={24} md={12}><Form.Item name="setupPackId" label="Start with the setup of"><Select allowClear placeholder="Standard setup" options={packs.filter((p) => p.latest).map((p) => ({ value: p.id, label: p.name }))} /></Form.Item></Col>}
          <Col xs={12} md={6}><Form.Item name="packageFrom" label="Starts" dependencies={['demoRecords', 'kind']} rules={[({ getFieldValue }) => ({ validator: (_, v: string) => (v && v > plusDays(0) && getFieldValue('kind') !== 'production' && getFieldValue('demoRecords') ? Promise.reject(new Error('Fictional records need a start today or earlier.')) : Promise.resolve()) })]}><DayInput /></Form.Item></Col>
          {!temporary && <Col xs={12} md={6}><Form.Item name="packageTo" label="Package ends" dependencies={['packageFrom']} rules={[({ getFieldValue }) => ({ validator: (_, v: string) => (v && v < (getFieldValue('packageFrom') || plusDays(0)) ? Promise.reject(new Error('Package ends must not be before Starts.')) : Promise.resolve()) })]}><DayInput /></Form.Item></Col>}
          {production && <Col xs={24} md={12}><Form.Item name="orderReference" label="Signed order reference" rules={need('Signed order reference is required.')}><Input maxLength={200} /></Form.Item></Col>}
          {production && <Col xs={24} md={12}><Form.Item name="baaReference" label="Business associate agreement reference"><Input maxLength={200} /></Form.Item></Col>}
          {production && <Col xs={24} md={12}><Form.Item name="baaSignedOn" label="BAA signed on"><DayInput /></Form.Item></Col>}
        </Row>
      </Section>
      <Section title="First administrator" >
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="adminName" label="Administrator name" rules={production ? need('Administrator name is required.') : []}><Input maxLength={120} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="adminEmail" label="Email" rules={[...(production ? need('Email is required.') : []), { type: 'email', message: 'Enter a valid email address.' }]}><Input maxLength={200} /></Form.Item></Col>
        </Row>
      </Section>
      <Section title="Health plans" >
        <Form.List name="cells">
          {(fields, { add, remove }) => (
            <>
              {fields.map((f) => (
                <Row key={f.key} gutter={8} align="top">
                  <Col xs={24} md={11}><Form.Item name={[f.name, 'planId']} rules={need('Health plan is required.')}><Select placeholder="Health plan" aria-label="Health plan" options={options.plans} showSearch={{ optionFilterProp: 'label' }} /></Form.Item></Col>
                  <Col xs={20} md={11}><Form.Item name={[f.name, 'program']} rules={need('Program is required.')}><Select placeholder="Program" aria-label="Program" options={options.programs} showSearch={{ optionFilterProp: 'label' }} /></Form.Item></Col>
                  <Col xs={4} md={2}><Button type="text" icon={<Icon name="trash" />} aria-label="Remove health plan" onClick={() => remove(f.name)} /></Col>
                </Row>
              ))}
              <Button icon={<Icon name="plus" />} onClick={() => add({})}>Add health plan</Button>
            </>
          )}
        </Form.List>
      </Section>
      {production && (
        <Section title="Onboarding" >
          <Form.Item name="onboarding" valuePropName="checked"><Checkbox>Start the onboarding plan</Checkbox></Form.Item>
          <Form.Item name="targetOn" label="Go-live date" className="pc-short"><DayInput /></Form.Item>
        </Section>
      )}
      <Space className="ss-gap-top"><Button type="primary" htmlType="submit" size="large" loading={busy} disabled={blocked}>Create agency</Button><Link to="/console/agencies"><Button size="large">Cancel</Button></Link>{busy && <span role="status">Creating the agency. This takes about half a minute.</span>}</Space>
    </Form>
    </>
  );
}
