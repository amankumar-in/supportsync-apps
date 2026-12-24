import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { screenUnlocked } from './lock';
import { startOver } from './trail';

/** Signs in and says where to go: to the code of the second step where one is set, else to the page that was asked for. */
export async function signIn(client: QueryClient, email: string, password: string, next?: string | null): Promise<string> {
  const result = await api<{ twoFactorRedirect?: boolean }>('/api/auth/sign-in/email', { json: { email: email.trim().toLowerCase(), password } });
  startOver();
  if (result && typeof result === 'object' && result.twoFactorRedirect) return `/sign-in/verify${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  return askNext(client, next);
}
/** Where to go once signed in. What an earlier person had open is forgotten. */
export function askNext(client: QueryClient, next?: string | null): string { startOver(); screenUnlocked(); client.clear(); return next && next.startsWith('/') && !next.startsWith('//') ? next : '/'; }
