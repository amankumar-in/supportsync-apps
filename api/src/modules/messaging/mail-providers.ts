// Reading a person's own mailbox: Gmail (messages.list, messages.get with format=raw) and Microsoft Graph (messages, messages/{id}/$value).
// Both give the whole message as MIME. Read only. OAuth clients from the environment, the same as for calendars.
// NOT yet run against a live account: there are no credentials in this environment; tests stand in for the provider with a fake fetch.
import { callJson, ProviderError, type FetchLike, type Tokens } from '../scheduling/sync/adapter.js';

export interface MailAdapter {
  configured(): boolean;
  authUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<{ tokens: Tokens; email: string | null }>;
  refresh(tokens: Tokens): Promise<Tokens>;
  /** IDs of the sent and received messages since a moment, drafts and junk left out. */
  list(tokens: Tokens, since: Date): Promise<string[]>;
  /** One message as it was sent, in MIME. */
  raw(tokens: Tokens, id: string): Promise<string>;
}

const form = (values: Record<string, string>) => new URLSearchParams(values).toString();
type TokenAnswer = { access_token: string; expires_in: number; refresh_token?: string; scope?: string; id_token?: string };
const claimed = (idToken: string | undefined): string | null => { try { const c = JSON.parse(Buffer.from(idToken?.split('.')[1] ?? '', 'base64url').toString('utf8')) as { email?: string; preferred_username?: string }; return (c.email ?? c.preferred_username ?? null)?.toLowerCase() ?? null; } catch { return null; } };

interface Vendor { name: string; login: () => string; token: () => string; scopes: string; extra: Record<string, string>; id: () => string; secret: () => string }

function oauth(v: Vendor, fetchImpl: FetchLike, nowMs: () => number) {
  const ask = (body: Record<string, string>) => callJson<TokenAnswer>(fetchImpl, v.token(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ ...body, client_id: v.id(), client_secret: v.secret() }) });
  const kept = (t: TokenAnswer, before?: Tokens): Tokens => ({ access_token: t.access_token, refresh_token: t.refresh_token ?? before?.refresh_token ?? null, expires_at: nowMs() + t.expires_in * 1000, scope: t.scope ?? before?.scope ?? null });
  return {
    configured: () => Boolean(v.id() && v.secret()),
    authUrl: (state: string, redirectUri: string) => `${v.login()}?${form({ client_id: v.id(), redirect_uri: redirectUri, response_type: 'code', scope: v.scopes, state, ...v.extra })}`,
    async exchangeCode(code: string, redirectUri: string) { const t = await ask({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' }); return { tokens: kept(t), email: claimed(t.id_token) }; },
    async refresh(tokens: Tokens) {
      if (!tokens.refresh_token) throw new ProviderError(401, `${v.name} did not give a refresh token; connect the mailbox again.`);
      return kept(await ask({ refresh_token: tokens.refresh_token, grant_type: 'refresh_token' }), tokens);
    },
  };
}

const bearer = (tokens: Tokens) => ({ headers: { Authorization: `Bearer ${tokens.access_token}` } });
const MOST = 500;

export function gmailAdapter(fetchImpl: FetchLike = fetch as unknown as FetchLike, nowMs: () => number = Date.now): MailAdapter {
  const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
  return {
    ...oauth({ name: 'Google', login: () => 'https://accounts.google.com/o/oauth2/v2/auth', token: () => 'https://oauth2.googleapis.com/token', scopes: 'openid email https://www.googleapis.com/auth/gmail.readonly', extra: { access_type: 'offline', prompt: 'consent' }, id: () => process.env.GOOGLE_CLIENT_ID ?? '', secret: () => process.env.GOOGLE_CLIENT_SECRET ?? '' }, fetchImpl, nowMs),
    async list(tokens, since) {
      const ids: string[] = []; let pageToken: string | undefined;
      do {
        const page = await callJson<{ messages?: Array<{ id: string }>; nextPageToken?: string }>(fetchImpl, `${API}/messages?${form({ q: `after:${Math.floor(since.getTime() / 1000)} -in:drafts -in:spam -in:trash -in:chats`, maxResults: '100', ...(pageToken ? { pageToken } : {}) })}`, bearer(tokens));
        ids.push(...(page.messages ?? []).map((m) => m.id)); pageToken = page.nextPageToken;
      } while (pageToken && ids.length < MOST);
      return ids;
    },
    async raw(tokens, id) {
      const message = await callJson<{ raw: string }>(fetchImpl, `${API}/messages/${encodeURIComponent(id)}?format=raw`, bearer(tokens));
      return Buffer.from(message.raw, 'base64url').toString('utf8');
    },
  };
}

export function graphMailAdapter(fetchImpl: FetchLike = fetch as unknown as FetchLike, nowMs: () => number = Date.now): MailAdapter {
  const GRAPH = 'https://graph.microsoft.com/v1.0/me';
  const tenant = () => `https://login.microsoftonline.com/${process.env.MICROSOFT_TENANT ?? 'common'}/oauth2/v2.0`;
  return {
    ...oauth({ name: 'Microsoft', login: () => `${tenant()}/authorize`, token: () => `${tenant()}/token`, scopes: 'openid email offline_access Mail.Read', extra: { response_mode: 'query' }, id: () => process.env.MICROSOFT_CLIENT_ID ?? '', secret: () => process.env.MICROSOFT_CLIENT_SECRET ?? '' }, fetchImpl, nowMs),
    async list(tokens, since) {
      const ids: string[] = [];
      let url: string | undefined = `${GRAPH}/messages?${form({ $filter: `receivedDateTime ge ${since.toISOString()} and isDraft eq false`, $select: 'id', $top: '100' })}`;
      while (url && ids.length < MOST) {
        const page: { value?: Array<{ id: string }>; '@odata.nextLink'?: string } = await callJson(fetchImpl, url, bearer(tokens));
        ids.push(...(page.value ?? []).map((m) => m.id)); url = page['@odata.nextLink'];
      }
      return ids;
    },
    raw: (tokens, id) => callJson<string>(fetchImpl, `${GRAPH}/messages/${encodeURIComponent(id)}/$value`, bearer(tokens)),
  };
}

export const mailAdapters: Record<'google' | 'microsoft', MailAdapter> = { google: gmailAdapter(), microsoft: graphMailAdapter() };
