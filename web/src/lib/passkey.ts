// A passkey is the face, fingerprint or screen lock of the person's own device, or a security key.
import { browserSupportsWebAuthn, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api';

export type PasskeyRequest = PublicKeyCredentialRequestOptionsJSON;
export const passkeysWork = (): boolean => browserSupportsWebAuthn();
/** The address where passkeys work, when this page stands at another one: there the browser refuses a passkey before anybody is asked. Null: they work here, or it is not known yet. */
export function useKeyHome(): string | null {
  const home = useQuery({ queryKey: ['passkeys-at'], queryFn: () => api<{ origin: string }>('/api/public/passkeys-at'), staleTime: Infinity, retry: false }).data?.origin; if (!home) return null;
  const host = new URL(home).hostname; const here = window.location.hostname; return here === host || here.endsWith(`.${host}`) ? null : home;
}
const USED = 'supportsync.passkeyUsed';
/** This browser signed in with a passkey before. Nothing about whose. */
export const passkeyBefore = (): boolean => localStorage.getItem(USED) === '1';
/** What the browser's own window answered. Null when the person closed it, which is nothing to report. */
export async function askPasskey(options: PasskeyRequest): Promise<object | null> {
  try { return await startAuthentication({ optionsJSON: options }); } catch (e) { if (['NotAllowedError', 'AbortError'].includes((e as Error).name)) return null; throw new Error('The passkey did not work. Try again.'); }
}
/** The passkey has just worked in this browser. */
export const passkeyWorked = () => localStorage.setItem(USED, '1');
export async function signInWithPasskey(): Promise<boolean> {
  const answer = await askPasskey(await api<PasskeyRequest>('/api/auth/passkey/generate-authenticate-options')); if (!answer) return false;
  await api('/api/auth/passkey/verify-authentication', { json: { response: answer } }); passkeyWorked(); return true;
}
/** What a new passkey is called until the person says otherwise: the device it is made on. */
export const deviceWord = (): string => /iPhone|iPad/.exec(navigator.userAgent)?.[0] ?? (/Android/.test(navigator.userAgent) ? 'Android' : /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac OS/.test(navigator.userAgent) ? 'Mac' : 'Security key');
/** Adds a passkey to the person's account. `oneDevice`: a security key or another key that is never copied. */
export async function addPasskey(name: string, oneDevice = false): Promise<boolean> {
  const options = await api<PublicKeyCredentialCreationOptionsJSON>(`/api/auth/passkey/generate-register-options${oneDevice ? '?authenticatorAttachment=cross-platform' : ''}`); let answer;
  try { answer = await startRegistration({ optionsJSON: options }); } catch (e) {
    if (['NotAllowedError', 'AbortError'].includes((e as Error).name)) return false;
    throw new Error((e as Error).name === 'InvalidStateError' ? 'This device already has a passkey for your account.' : 'The passkey could not be added. Try again.');
  }
  try { await api('/api/auth/passkey/verify-registration', { json: { response: answer, name } }); } catch (e) { throw e instanceof ApiError && e.status < 500 ? e : new Error('The passkey could not be added. Try again.'); }
  return true;
}
