// Where a connected app sends a person to sign in and allow it. A member goes on to the member website's own page; staff answer here.
// Precedent: the SMART on FHIR authorization page of the large hospital records systems.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Navigate, useParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { RESOURCE_WORDS } from '../modules/health-exchange/types';
import { SearchMember } from './ConnectMember';
import { PublicFrame } from '../modules/calendar/public/PublicFrame';
import { Icon } from '../ui/Icon';
import { Nothing } from '../ui/Page';
import '../styles/health-exchange.css';

interface Start { kind: 'member' | 'staff' | 'system'; app: string; agency: { id: string; name: string; slug: string } }
interface Ask { app: string; agency: string; person: string; resources: string[]; keeps_access: boolean; needs_member: boolean; member: { id: string; name: string } | null }

export function ConnectPage() {
  const { id = '' } = useParams(); const q = useQuery({ queryKey: ['connect', id], queryFn: () => api<Start>(`/api/connect/${id}`), retry: false, staleTime: Infinity });
  if (q.isLoading) return <Gate><Skeleton active /></Gate>;
  if (!q.data) return <Gate><Gone error={q.error} /></Gate>;
  return q.data.kind === 'member' ? <Navigate to={`/my/connect/${id}`} replace /> : <StaffAsk id={id} agency={q.data.agency} />;
}

function StaffAsk({ id, agency }: { id: string; agency: Start['agency'] }) {
  const headers = { 'x-agency-id': agency.id }; const [member, setMember] = useState<string | null>(null); const [busy, setBusy] = useState<'allow' | 'deny' | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['connect-staff', id], queryFn: () => api<Ask>(`/api/connect/${id}/staff`, { headers }), retry: false, staleTime: Infinity, refetchOnWindowFocus: false }); const d = q.data;
  const answer = async (allow: boolean) => { setBusy(allow ? 'allow' : 'deny'); setProblem(null); try { const { redirect } = await api<{ redirect: string }>(`/api/connect/${id}/staff`, { json: { allow, member_id: member }, headers }); window.location.assign(redirect); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not finish. Please try again.'); setBusy(null); } };
  if (q.isLoading) return <Gate agency={agency.name}><Skeleton active /></Gate>;
  if (!d) return <Gate agency={agency.name}><Gone error={q.error} /></Gate>;
  return (
    <Gate agency={d.agency}>
      <div className="calb-intro">
        <h1>Allow {d.app} to open records?</h1>
        <p>Signed in as {d.person}</p>
      </div>
      {d.member && <p className="ss-gap-top">Member: <strong>{d.member.name}</strong></p>}
      {d.needs_member && <SearchMember agencyId={agency.id} value={member} onChange={setMember} />}
      <h2 className="hx-gate-sub">{d.app} can read</h2>
      <ul className="calp-facts l-list">{d.resources.map((r) => <li key={r}><Icon name="ok" size={20} /><span>{RESOURCE_WORDS[r] ?? r}</span></li>)}</ul>
      <p className="hx-quiet">{d.keeps_access ? 'The app stays connected until you or an administrator disconnects it.' : 'The app can read records for one hour.'} It sees only what your role can see.</p>
      {problem && <Alert type="error" showIcon title={problem} />}
      <div className="calp-actions"><Button type="primary" size="large" block disabled={d.needs_member && !member} loading={busy === 'allow'} onClick={() => void answer(true)}>Allow</Button><Button size="large" block loading={busy === 'deny'} onClick={() => void answer(false)}>Do not allow</Button></div>
    </Gate>
  );
}

/** The page an app sends a person to stands outside the workspace, in the frame of the other public pages. */
function Gate({ agency, children }: { agency?: string; children: ReactNode }) { return <PublicFrame agency={{ name: agency ?? 'SupportSync' }} own={!agency} sheet="narrow">{children}</PublicFrame>; }
function Gone({ error }: { error: unknown }) { return <Nothing sign="link" title={error instanceof ApiError ? error.message : 'This sign-in request was not found.'}>Go back to the app and sign in again.</Nothing>; }
