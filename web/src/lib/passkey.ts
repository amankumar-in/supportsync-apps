// A passkey is the face, fingerprint or screen lock of the person's own device, or a security key.
import { browserSupportsWebAuthn, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { api, ApiError } from './api';

export type PasskeyRequest = PublicKeyCredentialRequestOptionsJSON;
export const passkeysWork = (): boolean => browserSupportsWebAuthn();
/** What the browser's own window answered. Null when the person closed it, which is nothing to report. */
export async function askPasskey(options: PasskeyRequest): Promise<object | null> {
  try { return await startAuthentication({ optionsJSON: options }); } catch (e) { if (['NotAllowedError', 'AbortError'].includes((e as Error).name)) return null; throw new Error('The passkey did not work. Try again.'); }
}
export async function signInWithPasskey(): Promise<boolean> {
  const answer = await askPasskey(await api<PasskeyRequest>('/api/auth/passkey/generate-authenticate-options')); if (!answer) return false;
  await api('/api/auth/passkey/verify-authentication', { json: { response: answer } }); return true;
}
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
