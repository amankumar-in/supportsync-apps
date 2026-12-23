import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { SIGNED_IN } from './activity';
import { startOver } from './trail';

/** Signs in and says where to go: to the code of the second step where one is set, else to the page that was asked for. */
export async function signIn(client: QueryClient, email: string, password: string, next?: string | null): Promise<string> {
  const result = await api<{ twoFactorRedirect?: boolean }>('/api/auth/sign-in/email', { json: { email: email.trim().toLowerCase(), password } });
  sessionStorage.setItem(SIGNED_IN, 'yes'); startOver();
  if (result && typeof result === 'object' && result.twoFactorRedirect) return `/sign-in/verify${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  client.clear(); return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}
