// For an account that opens more than one place: asked at every sign-in, with the place of last time marked. The account menu switches later.
// Precedents: Hex's "Choose your workspace" (what you are in each), Attio's "Where to?", Steep's foot with the person and Log out.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Spin } from 'antd';
import { Navigate, useNavigate } from 'react-router';
import { ApiError } from '../lib/api';
import { doors, lastDoor, leaveAccount, openDoor, type Door as To } from '../lib/sign-in';
import type { IconName } from '../ui/Icon';
import { AuthLayout } from './AuthLayout';
import { Door, Doors, Signed } from './auth-parts';
import { useSignInWords } from './auth-words';

const MARK: Record<To['place'], IconName> = { staff: 'office', member: 'home', console: 'admin' };
export function ChoosePage() {
  const { w } = useSignInWords(); const navigate = useNavigate(); const client = useQueryClient();
  const mine = useQuery({ queryKey: ['doors'], queryFn: doors, retry: false, staleTime: 0 });
  if (mine.error instanceof ApiError && mine.error.status === 401) return <Navigate to="/sign-in" replace />;
  if (mine.data?.doors.length === 1) return <Navigate to={openDoor(mine.data.doors[0]!)} replace />;
  const last = lastDoor(); const name = (d: To) => d.name ?? (d.place === 'console' ? w.console : d.place === 'member' ? w.member : w.staff);
  const line = (d: To) => [d.company ? w.salesPlace : d.role ?? (d.place === 'member' ? w.memberWhy : null), d.asks === 'passkey' ? w.asksPasskey : d.asks === 'sso' ? w.asksWork : d.asks ? w.asksSecond : null].filter(Boolean).map((x, i) => (i ? x!.charAt(0).toLowerCase() + x!.slice(1) : x)).join(', ');
  return (
    <AuthLayout title={w.choose}>
      <h1 className="ss-auth-title">{w.choose}</h1>
      {mine.isError ? <><Alert type="error" showIcon title={w.offline} className="ss-gap-bottom" /><Button size="large" block onClick={() => void mine.refetch()}>{w.tryAgain}</Button></> : !mine.data ? <Spin /> : <>
        <Doors label={w.choose}>{mine.data.doors.map((d) => <Door key={d.agency_id ?? d.place} icon={d.company ? 'shop' : MARK[d.place]} title={name(d)} line={line(d)} end={last === (d.agency_id ?? d.place) && <em className="ss-door-last">{w.lastTime}</em>} onClick={() => { client.removeQueries({ queryKey: ['meta'] }); navigate(openDoor(d)); }} />)}</Doors>
        <Signed {...mine.data.who} out={w.signOut} onOut={() => void leaveAccount(client).then(() => navigate('/sign-in?reason=out'))} />
      </>}
    </AuthLayout>
  );
}
