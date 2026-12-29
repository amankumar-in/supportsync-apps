// Work without a connection: the visits kept on this device, what waits to be sent and what somebody must decide. The same page stands inside the app and, when a phone opens the app where there is no signal, alone:
// then a password for this device opens it, and nothing on it may ask the server or the agency's setup. Precedents: Epic Rover, Salesforce Field Service, the offline page of Notion.
import { App, Alert, Button, Form, Input, Select, Space } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { markActivity, lastActivity, watchActivity } from '../../lib/activity';
import { useOnline } from '../../lib/connection';
import { formatDateTime, setDisplayTimeZone } from '../../lib/format';
import { allowHere, choosePassword, dropVisit, enterWithPassword, lockStore, people, send, setAlone, takeBack, useOffline, type OfflineState, type Waiting } from '../../lib/offline';
import { BrandLogo } from '../../shell/Brand';
import { Ask } from '../programs/Ask';
import { deviceName, NewPassword } from './KeepVisit';
import { BarSlot } from '../../ui/Frame';
import { Head, Nothing, Notice, Page, Section, Status } from '../../ui/Page';
import { KIND, isOf, keptOf } from './data';
import { NewPerson } from './NewPerson';
import { VisitView, whenOf, type Doing } from './VisitView';
import '../../styles/offline.css';

const IDLE = 15;
/** The page when the app could not be loaded because there is no connection. */
export function OfflineAlone() {
  const state = useOffline(); const online = useOnline(); const [bar, setBar] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setAlone(true); watchActivity(); markActivity(); const minutes = Number(localStorage.getItem('supportsync.idle')) || IDLE;
    const timer = window.setInterval(() => { if (Date.now() - lastActivity() > minutes * 60_000) lockStore(); }, 1000); return () => { window.clearInterval(timer); setAlone(false); };
  }, []);
  // Times are the agency's, as everywhere else. Set while drawing, so the first line already has it.
  const zone = state.visits.map((v) => keptOf(v).time_zone)[0]; if (zone) setDisplayTimeZone(zone);
  return (
    <div className="of-alone">
      <header className="of-bar"><div ref={setBar} /><BrandLogo tone="auto" className="of-logo" /><span className="of-bar-end">{online ? <a href="/"><Button type={state.store === 'open' ? 'default' : 'primary'}>Open SupportSync</Button></a> : <Status tone="none">No connection</Status>}</span></header>
      <main><BarSlot value={bar}>{state.store === 'open' ? <OfflinePage alone /> : <Unlock />}</BarSlot></main>
    </div>
  );
}

function Unlock() {
  const [who, setWho] = useState<Array<{ owner: string; person: string }> | null>(null); const [form] = Form.useForm<{ owner: string; password: string }>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { void people().then((list) => { setWho(list); if (list.length === 1) form.setFieldsValue({ owner: list[0]!.owner }); }); }, [form]);
  const open = async (v: { owner: string; password: string }) => {
    setBusy(true); setProblem(null); const r = await enterWithPassword(v.owner, v.password); setBusy(false); if (r.ok) { markActivity(); return; } form.setFieldValue('password', '');
    if (r.left > 0) setProblem(`The password is incorrect. ${r.left === 1 ? '1 try' : `${r.left} tries`} left.`); else { setProblem(null); setWho(await people()); }
  };
  if (!who) return null;
  if (!who.length) return <Page className="of-lock"><h1>No connection</h1><p>Sign in when you are connected. Work that was not sent stays on this device until then.</p></Page>;
  return (
    <Page className="of-lock">
      <h1>Offline work</h1>
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void open(v)}>
        {who.length > 1 ? <Form.Item name="owner" label="Your name" rules={[{ required: true, message: 'Your name is required.' }]}><Select size="large" options={who.map((w) => ({ value: w.owner, label: w.person }))} /></Form.Item> : <><Form.Item name="owner" hidden><Input /></Form.Item><p>{who[0]!.person}</p></>}
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form.Item name="password" label="Offline password" rules={[{ required: true, message: 'Offline password is required.' }]}><Input.Password size="large" autoComplete="off" autoFocus maxLength={200} /></Form.Item>
        <Button type="primary" size="large" block htmlType="submit" loading={busy}>Unlock</Button>
      </Form>
    </Page>
  );
}

/** `more` and `decisions` come from the app around it; alone there is neither. */
export function OfflinePage({ alone, more, decisions }: { alone?: boolean; more?: React.ReactNode; decisions?: React.ReactNode }) {
  const state = useOffline(); const online = useOnline(); const [at] = useSearchParams(); const navigate = useNavigate(); const { modal, message } = App.useApp();
  const [adding, setAdding] = useState<'lead' | 'contact' | null>(null); const [setting, setSetting] = useState(false);
  // Keeping a visit sets a device up too; somebody who only meets partners and leads does it here.
  const ready = state.store === 'open' && state.password;
  const visit = state.visits.find((v) => v.id === at.get('visit')); const doing = at.get('do') as Doing | null; const here = window.location.pathname;
  const go = (v: string | null, d?: Doing | null) => { const q = new URLSearchParams({ ...(v ? { visit: v } : {}), ...(d ? { do: d } : {}) }).toString(); void navigate(q ? `${here}?${q}` : here); window.scrollTo(0, 0); };
  const remove = (id: string) => { const k = keptOf(state.visits.find((v) => v.id === id)!); const waits = state.waiting.some((w) => isOf(w, k)); modal.confirm({ title: 'Remove this visit from the device?', content: waits ? 'What you wrote stays and is sent.' : 'You need a connection to make it available again.', okText: 'Remove', onOk: async () => { await dropVisit(id); go(null); void message.success('Visit removed from this device'); } }); };
  if (visit) return <Page className="of"><VisitView visit={visit} state={state} alone={Boolean(alone)} doing={doing} open={(d) => go(visit.id, d)} onBack={() => go(null)} onRemove={() => remove(visit.id)} /></Page>;
  return (
    <Page cards parts className="of">
      <Head title="Offline work" status={alone ? undefined : <Status tone={online ? 'good' : 'none'}>{online ? 'Connected' : 'No connection'}</Status>} actions={more} />
      <Notice of={[online && state.problem && { tone: 'warn', title: 'Some work is not sent yet', why: state.problem, action: <Button size="small" onClick={() => void send()}>Try again</Button> }, alone && online && state.waiting.length > 0 && { tone: 'info', title: 'You are connected again', why: 'Sign in to send what waits here.', action: <a href="/"><Button size="small">Open SupportSync</Button></a> }]} />
      {decisions}
      {state.visits.length ? <Section title="Visits on this device" count={state.visits.length}>
        <ul className="of-rows">{state.visits.toSorted((a, b) => keptOf(a).start_at.localeCompare(keptOf(b).start_at)).map((v) => { const k = keptOf(v); return <li key={v.id}><button type="button" onClick={() => go(v.id)}><b>{k.check_online ? 'Visit' : k.member.name}</b><span>{whenOf(k)}</span><small>{k.check_online ?? `Kept until ${formatDateTime(v.expiresAt)}`}</small></button></li>; })}</ul>
      </Section> : <section className="ss-box of-empty"><Nothing sign="offline" title="No visits on this device" action={!alone && state.mayKeep ? <Link to="/calendar"><Button>Open calendar</Button></Link> : undefined}>{!alone && state.mayKeep ? 'Open an appointment and choose Make available offline. It stays here when there is no connection.' : 'Visits kept for use without a connection wait here.'}</Nothing></section>}
      {!alone && online && state.mayKeep && !ready && <Section title="Someone you meet" extra={<Button size="small" onClick={() => setSetting(true)}>Set up this device</Button>}><p className="of-none">Write a lead or a contact where there is no connection.</p></Section>}
      {setting && <Ask title="Set up this device" ok="Set up" done="This device keeps your work offline" onClose={() => setSetting(false)} initial={{ name: deviceName() }}
        run={async (v) => { if (state.store === 'open') await choosePassword(String(v.password)); else await allowHere(String(v.name ?? deviceName()), String(v.password)); }}>
        {state.store === 'off' && <Form.Item name="name" label="Name of this device" rules={[{ required: true, whitespace: true, message: 'Name of this device is required.' }]}><Input maxLength={120} /></Form.Item>}<NewPassword /></Ask>}
      {state.store === 'open' && state.mayKeep && (alone || ready) && <Section title="Someone you meet" extra={<Space><Button size="small" onClick={() => setAdding('contact')}>New contact</Button><Button size="small" onClick={() => setAdding('lead')}>New lead</Button></Space>}><p className="of-none">Saved on this device, and sent when you are connected.</p></Section>}
      {adding && <NewPerson kind={adding} onClose={() => setAdding(null)} />}
      {state.waiting.length > 0 && <Waits state={state} online={online && !alone} open={go} />}
    </Page>
  );
}

function Waits({ state, online, open }: { state: OfflineState; online: boolean; open: (visit: string, doing: Doing) => void }) {
  const { modal, message } = App.useApp();
  const drop = (w: Waiting) => modal.confirm({ title: `Delete ${KIND[w.kind].toLowerCase()}?`, content: 'It was not sent. What you wrote is lost.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { if (await takeBack(w.id)) void message.success('Deleted'); else void message.warning('It is being sent already.'); } });
  const place = (w: Waiting): [string, Doing] | null => { if (w.sending || (w.kind !== 'note' && w.kind !== 'form')) return null; const v = state.visits.find((x) => isOf(w, keptOf(x))); return v ? [v.id, w.kind === 'note' ? 'note' : `form:${String(w.data.form_id)}`] : null; };
  return (
    <Section title="Not sent yet" count={state.waiting.length} extra={online && <Button data-saves size="small" loading={state.syncing} onClick={() => void send()}>Send now</Button>}>
      <ul className="of-rows">{state.waiting.map((w) => {
        const to = place(w); const words = <><b>{KIND[w.kind]}{w.about ? `, ${w.about}` : ''}</b><span>{formatDateTime(w.madeAt)}{w.sending && state.syncing ? ', sending' : ''}</span></>;
        return <li key={w.id}>{to ? <button type="button" onClick={() => open(...to)}>{words}</button> : <div>{words}</div>}{!w.sending && <Button type="text" size="small" onClick={() => drop(w)}>Delete</Button>}</li>;
      })}</ul>
    </Section>
  );
}
