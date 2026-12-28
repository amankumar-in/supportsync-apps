// The work of a setup part by part, and the receipt: what was set up, from which pack in which version, what is not confirmed, and what is left for whom. It can be printed.
import { Alert, Button, Form, Input, Modal, Space } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { Facts, Section, Status, type Tone } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { CopyLink } from './NewAgencyPage';

export type Party = 'agency' | 'supportsync' | 'other';
export const WHO: Record<Party, string> = { agency: 'Agency', supportsync: 'SupportSync', other: 'Another office' };
export interface Answers { name: string | null; real: 'real' | 'demo' | null; kinds: string[]; counties: string[]; programs: string[]; plans: string[]; billing: string | null; staff: string | null; members: number | null; records: string | null; system: string | null; adminName: string | null; adminEmail: string | null; startOn: string | null; orderReference: string | null; baaReference: string | null; endsOn: string | null; examples: boolean }
interface Pick { value: string; label: string }
export interface Questions { kinds: Pick[]; counties: Pick[]; programs: Pick[]; plans: Pick[]; plansByCounty: Record<string, string[]>; staff: string[]; records: Pick[]; billing: Pick[] }
interface Part { key: string; title: string; state: 'waiting' | 'running' | 'done' | 'skipped' | 'failed'; text: string | null; skipped: Array<{ label: string; reason: string }> }
export interface SignIn { inviteUrl: string | null; inviteCode: string | null; onboardingUrl: string | null }
export interface Draft { id: string; state: 'draft' | 'running' | 'partly' | 'done' | 'dropped'; step: number; version: number; answers: Answers; leftOut: string[]; agencyId: string | null; parts: Part[]; createdBy: string; createdAt: string; updatedBy: string; updatedAt: string; startedBy: string | null; startedAt: string | null; finishedAt: string | null; open: Array<{ field: string; step: number; text: string }>; signIn?: SignIn | null }
interface Receipt extends Draft { package: { name: string; missing: string[] }; notes: string[]; startOn: string | null; left: Array<{ who: Party; title: string; due: string | null }>; notConfirmed: Array<{ title: string; rules: string[] }>; packs: Array<{ name: string; version: number; at: string }> }
const STATE: Record<Part['state'], [Tone, string]> = { waiting: ['none', 'Waiting'], running: ['info', 'In progress'], done: ['good', 'Done'], skipped: ['none', 'Skipped'], failed: ['bad', 'Failed'] };

/** What is still to do, with its day. */
export function LeftList({ left }: { left: Array<{ who: Party; title: string; due: string | null }> }) {
  return <ul className="pc-plain">{left.map((x) => <li key={x.title}>{x.title}{x.due ? `, ${formatDate(x.due)}` : ''}{x.who === 'other' ? ' (another office)' : ''}</li>)}</ul>;
}

/** The parts, and what can be done about one that failed. */
function Parts({ draft, may, onChanged }: { draft: Draft; may: boolean; onChanged: () => void }) {
  const { save, busy, problem, clear } = useSave(); const [skip, setSkip] = useState<Part | null>(null); const [form] = Form.useForm<{ reason: string }>(); const base = `/api/console/agencies/${draft.agencyId}/guided-setup`; const open = draft.state !== 'done' && Boolean(draft.agencyId);
  const again = async () => { if (await save(`${base}/continue`, 'POST', {}, '')) onChanged(); };
  const leave = async (v: { reason: string }) => { if (await save(`${base}/skip`, 'POST', { part: skip!.key, reason: v.reason }, 'Part skipped')) { setSkip(null); onChanged(); } };
  return <>
    {!skip && <Problem error={problem} />}
    <ul className="pc-setup-lines">{draft.parts.map((p) => <li key={p.key}>
      <div className="pc-setup-part"><strong>{p.title}</strong><Status tone={STATE[p.state][0]}>{STATE[p.state][1]}</Status>{may && open && p.state === 'failed' && <Button size="small" className="pc-setup-screen" disabled={busy} onClick={() => { clear(); form.resetFields(); setSkip(p); }}>Skip</Button>}</div>
      {p.text && <div className="pc-setup-why">{p.text}</div>}{p.skipped.length > 0 && <ul className="pc-plain">{p.skipped.map((s) => <li key={s.label}>{s.label}: {s.reason}</li>)}</ul>}
    </li>)}</ul>
    {may && open && <Button className="ss-gap-top pc-setup-screen" loading={busy && !skip} onClick={() => void again()}>{draft.parts.some((p) => p.state === 'failed') ? 'Try again' : 'Continue setup'}</Button>}
    <Modal open={Boolean(skip)} title={`Skip ${skip?.title ?? ''}`} okText="Skip" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setSkip(null)} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" onFinish={(v) => void leave(v)}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item></Form></Modal>
  </>;
}

/** Right after "Set up agency": the parts, and the sign-in of the first administrator, which is shown only here. */
export function SetupWork({ draft, signIn, onChanged }: { draft: Draft; signIn: SignIn | null; onChanged: () => void }) {
  return <>
    {signIn?.inviteUrl && <CopyLink label="Administrator invitation" url={signIn.inviteUrl} />}
    {signIn?.inviteCode && <Alert type="info" showIcon className="ss-gap-bottom" title={<>Enrollment code: <strong className="ss-num">{signIn.inviteCode}</strong></>} description="Read it to the administrator by phone. It works once, for 72 hours, and is not shown again." />}
    {signIn?.onboardingUrl && <CopyLink label="Onboarding link for the client" url={signIn.onboardingUrl} />}
    <Section title="Setup"><Parts draft={draft} may onChanged={onChanged} /></Section>
    {draft.agencyId && <Space className="ss-gap-top"><Link to={`/console/agencies/${draft.agencyId}?tab=setup`}><Button type="primary">Open agency</Button></Link></Space>}
  </>;
}

/** On the agency's page. An agency that was made with the long form has none. */
export function SetupReceipt({ id }: { id: string }) {
  const query = useConsole<{ receipt: Receipt | null }>(['agency', id, 'guided-setup'], `/api/console/agencies/${id}/guided-setup`); const may = useOperator().data?.keys.includes('tenants.manage') ?? false;
  return <QueryState query={query}>{({ receipt: r }) => r && (
    <div className="pc-receipt">
      <Section title="Setup receipt" extra={<Button size="small" className="pc-setup-screen" onClick={() => window.print()}>Print</Button>}>
        <Facts items={[['Agency', r.answers.name], ['Type', r.answers.real === 'real' ? 'Real agency' : 'Demo'], ['Package', r.package.name], ['Set up by', r.startedBy], ['Finished', r.finishedAt ? formatDateTime(r.finishedAt) : 'Not finished'], r.startOn && ['Start date', formatDate(r.startOn)], r.answers.orderReference && ['Signed order', r.answers.orderReference]]} />
        <Parts draft={r} may={may} onChanged={() => void query.refetch()} />
      </Section>
      {r.packs.length > 0 && <Section title="Packs"><ul className="pc-plain">{r.packs.map((p) => <li key={p.name + p.version + p.at}>{p.name}, version {p.version}, {formatDate(p.at)}</li>)}</ul></Section>}
      {(r.notConfirmed.length > 0 || r.package.missing.length > 0) && <Section title="Not confirmed"><ul className="pc-plain">{r.notConfirmed.map((g) => <li key={g.title}>{g.title}: {g.rules.join(', ')}</li>)}{r.package.missing.length > 0 && <li>Not in the package: {r.package.missing.join(', ')}</li>}</ul></Section>}
      {(['agency', 'other', 'supportsync'] as const).map((who) => { const left = r.left.filter((x) => x.who === who); return left.length > 0 && <Section key={who} title={`Left for: ${WHO[who]}`} count={left.length}><LeftList left={left} /></Section>; })}
    </div>
  )}</QueryState>;
}
