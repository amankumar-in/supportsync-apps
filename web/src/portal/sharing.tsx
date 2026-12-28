// The member's own copy of the record, the apps they connected and one-time codes. Precedent: MyChart (Download My Record, Linked
// Apps, Share Everywhere).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Input, Radio, Result, Skeleton, Tag } from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { acting, papi, portalDownload, PortalError } from './api';
import { clockTime, longDate, usePortal } from './context';
import { Icon, type IconName } from '../ui/Icon';
import { say } from './say';
import { Frame } from './setup';
import '../styles/health-exchange.css';

interface AppRow { id: string; app: string; connected_at: string; last_used_at: string | null; resources: string[]; mine: boolean }
interface CodeRow { id: string; shared_with: string; created_at: string; expires_at: string; opened_at: string | null; opened_by: string | null; state: 'waiting' | 'opened' | 'cancelled' | 'expired' }
type Sharing = { available: false } | { available: true; self: boolean; slug: string; apps_on: boolean; codes_on: boolean; apps: AppRow[]; codes: CodeRow[] };

/** One thing a member does now and then with the record: a line that opens. */
function Fold({ mark, title, says, open, children }: { mark: IconName; title: string; says?: string; open?: boolean; children: ReactNode }) {
  return <details open={open}><summary className="pt-fold-line"><Icon name={mark} size={20} /><span><strong>{title}</strong>{says && <span>{says}</span>}</span><Icon name="down" size={20} /></summary><div>{children}</div></details>;
}

/** Downloading, the connected apps and one-time codes stand as three lines under the record: they are rare, and what a person reads leads. */
export function SharingCards() {
  const { t, lang } = usePortal(); const { message, modal } = App.useApp(); const [format, setFormat] = useState<'pdf' | 'ccda' | 'fhir'>('pdf'); const [busy, setBusy] = useState<string | null>(null); const [who, setWho] = useState(''); const [made, setMade] = useState<{ code: string; expires_at: string } | null>(null);
  const q = useQuery({ queryKey: ['portal-sharing', acting.get()], queryFn: () => papi<Sharing>('/api/portal/health/sharing') }); const s = q.data; if (!s?.available) return null;
  const run = async (key: string, work: () => Promise<unknown>, done?: string) => { setBusy(key); try { await work(); if (done) void message.success(done); await q.refetch(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(null); } };
  const names = (r: string[]) => r.map((x) => t.kinds[x] ?? x).join(', '); const address = `${window.location.host}/shared-record/${s.slug}`;
  return (
    <section className="pt-card pt-folds">
      <Fold mark="download" title={t.myRecord}>
        <Radio.Group value={format} onChange={(e) => setFormat(e.target.value as typeof format)} options={[{ value: 'pdf', label: t.formatPdf }, { value: 'ccda', label: t.formatCcda }, { value: 'fhir', label: t.formatFhir }]} aria-label={t.fileType} className="pt-choices" />
        <Button type="primary" size="large" loading={busy === 'file'} onClick={() => void run('file', () => portalDownload(`/api/portal/health/download?format=${format}`))}>{t.download}</Button>
        <p className="pt-meta">{t.keepSafe}</p>
      </Fold>
      {(s.apps_on || s.apps.length > 0) && <Fold mark="plugs" title={t.connectedApps} says={s.apps.length ? s.apps.map((a) => a.app).join(', ') : t.appsNone}>
        {s.apps.length ? <ul className="pt-list">{s.apps.map((a) => <li key={a.id}><span className="pt-list-main"><strong>{a.app}</strong><span>{t.canSee}: {names(a.resources)}</span><span className="pt-meta">{t.connectedOn(longDate(a.connected_at, lang))}{a.last_used_at ? ` · ${t.lastUsed(longDate(a.last_used_at, lang))}` : ''}</span><span><Button loading={busy === a.id} onClick={() => modal.confirm({ title: t.disconnectSure(a.app), content: t.disconnectNote, okText: t.disconnect, cancelText: t.cancel, onOk: () => run(a.id, () => papi(`/api/portal/health/apps/${a.id}/disconnect`, { json: {} }), t.disconnected) })}>{t.disconnect}</Button></span></span></li>)}</ul> : <p className="pt-quiet">{t.appsNone}</p>}
      </Fold>}
      {s.codes_on && <Fold mark="lock" title={t.shareCode} open={Boolean(made) || s.codes.some((c) => c.state === 'waiting') || undefined}>
        {made ? <><p>{t.codeGive}</p><strong className="hx-code">{made.code}</strong><p>{t.codeWhere} <strong className="hx-cell">{address}</strong></p><p className="pt-quiet">{t.codeUntil(clockTime(made.expires_at, lang))}</p><Button onClick={() => setMade(null)}>{t.doneWord}</Button></>
          : <><p>{t.codeIntro}</p><label className="pt-label" htmlFor="share-with">{t.codeWho}</label><Input id="share-with" maxLength={200} value={who} onChange={(e) => setWho(e.target.value)} /><Button type="primary" size="large" disabled={!who.trim()} loading={busy === 'code'} onClick={() => void run('code', async () => { setMade(await papi('/api/portal/health/codes', { json: { shared_with: who.trim() } })); setWho(''); })}>{t.codeMake}</Button></>}
        {s.codes.length > 0 && <ul className="pt-list">{s.codes.map((c) => <li key={c.id}><span className="pt-list-main"><strong>{c.shared_with}</strong><span className="pt-meta">{c.state === 'opened' ? t.codeOpened(c.opened_by ?? '', longDate(c.opened_at, lang)) : longDate(c.created_at, lang)}</span>{c.state === 'waiting' && <span><Button loading={busy === c.id} onClick={() => void run(c.id, async () => { await papi(`/api/portal/health/codes/${c.id}/cancel`, { json: {} }); setMade(null); }, t.codeCancelled)}>{t.codeCancel}</Button></span>}</span><Tag color={c.state === 'waiting' ? 'blue' : undefined}>{t.codeStates[c.state]}</Tag></li>)}</ul>}
      </Fold>}
    </section>
  );
}

interface Consent { app: string; agency: string; resources: string[]; keeps_access: boolean; people: Array<{ id: string; name: string; self: boolean }> }
/** Where a health app sends the member to allow or refuse it. */
export function ConnectAppPage() {
  const { id = '' } = useParams(); const { t } = usePortal(); const navigate = useNavigate(); const [person, setPerson] = useState<string | null>(acting.get()); const [off, setOff] = useState<string[]>([]); const [busy, setBusy] = useState<'allow' | 'deny' | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['portal-connect', id], queryFn: () => papi<Consent>(`/api/connect/${id}/member`), staleTime: Infinity, refetchOnWindowFocus: false }); const d = q.data;
  if (q.isLoading) return <Frame title={t.connectTitle}><Skeleton active /></Frame>;
  if (!d) { const e = q.error as PortalError | null; if (e?.status === 401) return <Frame title={t.connectTitle}><p className="pt-lead">{t.connectSignIn}</p><Button type="primary" size="large" block onClick={() => navigate(`/my/sign-in?next=${encodeURIComponent(`/my/connect/${id}`)}`)}>{t.signIn}</Button></Frame>; return <Frame title={t.connectTitle}><Result status="info" title={say(e, t)} /></Frame>; }
  if (!d.people.length) return <Frame title={t.connectTitle}><Result status="info" title={t.healthOff} /></Frame>;
  const chosen = d.people.find((p) => p.id === person) ?? d.people.find((p) => p.self) ?? d.people[0]!; const wanted = d.resources.filter((r) => !off.includes(r));
  const answer = async (allow: boolean) => { setBusy(allow ? 'allow' : 'deny'); setProblem(null); acting.set(chosen.id); try { const { redirect } = await papi<{ redirect: string }>(`/api/connect/${id}/member`, { json: { allow, resources: wanted } }); window.location.assign(redirect); } catch (e) { setProblem(say(e, t)); setBusy(null); } };
  return (
    <Frame title={t.connectAsk(d.app)}>
      <p className="pt-lead">{t.connectFrom(d.app, d.agency)}</p>
      {d.people.length > 1 && <><p><strong>{t.whoseRecord}</strong></p><Radio.Group className="hx-checks" value={chosen.id} onChange={(e) => setPerson(e.target.value as string)} options={d.people.map((p) => ({ value: p.id, label: p.name }))} /></>}
      <p><strong>{t.appCanSee}</strong></p>
      <Checkbox.Group className="hx-checks" value={wanted} onChange={(v) => setOff(d.resources.filter((r) => !(v as string[]).includes(r)))} options={d.resources.map((r) => ({ value: r, label: t.kinds[r] ?? r }))} />
      <p>{d.keeps_access ? t.keepsAccess : t.oneVisit}</p><p className="pt-quiet">{t.appWarning(d.agency)}</p>
      {problem && <p role="alert" className="hx-diff">{problem}</p>}
      <div className="hx-gate-actions"><Button type="primary" size="large" disabled={!wanted.length} loading={busy === 'allow'} onClick={() => void answer(true)}>{t.allowApp}</Button><Button size="large" loading={busy === 'deny'} onClick={() => void answer(false)}>{t.denyApp}</Button></div>
    </Frame>
  );
}
