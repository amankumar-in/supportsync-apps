// For an account that opens more than one side: choose once; the account menu switches later. Precedent: Google's account chooser.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Spin } from 'antd';
import { Navigate, useNavigate } from 'react-router';
import { api, ApiError } from '../lib/api';
import { choosePlace, HOME, places, type Place } from '../lib/sign-in';
import { AuthLayout } from './AuthLayout';
import { useSignInWords } from './auth-words';

export function ChoosePage() {
  const { w } = useSignInWords(); const navigate = useNavigate(); const client = useQueryClient();
  const mine = useQuery({ queryKey: ['places'], queryFn: places, retry: false, staleTime: 0 });
  if (mine.error instanceof ApiError && mine.error.status === 401) return <Navigate to="/sign-in" replace />;
  if (mine.data?.length === 1) return <Navigate to={HOME[mine.data[0]!]} replace />;
  const words: Record<Place, [string, string]> = { staff: [w.staff, w.staffWhy], member: [w.member, w.memberWhy], console: [w.console, w.consoleWhy] };
  const signOut = async () => { await api('/api/auth/sign-out', { json: {} }).catch(() => undefined); client.clear(); navigate('/sign-in'); };
  return (
    <AuthLayout title={w.choose} greet>
      <h1 className="ss-auth-title">{w.choose}</h1>
      {!mine.data ? <Spin /> : mine.data.map((place) => (
        <Button key={place} block size="large" className="ss-auth-place" onClick={() => { choosePlace(place); navigate(HOME[place]); }}>
          <strong>{words[place][0]}</strong><span>{words[place][1]}</span>
        </Button>
      ))}
      <p className="ss-auth-note">{w.switchLater}</p>
      <p className="ss-auth-note"><Button type="link" className="ss-auth-link-button" onClick={() => void signOut()}>{w.signOut}</Button></p>
    </AuthLayout>
  );
}
