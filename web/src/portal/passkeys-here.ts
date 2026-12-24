// A passkey works only at the address it was made for. The server knows ours, so at an agency's own address members sign in with their password.
import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { OWN_ADDRESS } from '../config';
export const passkeysHere = () => !OWN_ADDRESS && browserSupportsWebAuthn();

/** What this device knows about its passkey, so that the sign-in page leads with it (PORT-023). No name, no address. */
const HELD = 'ss-portal-passkey';
export const passkeyNote = () => { try { return localStorage.getItem(HELD); } catch { return null; } };
export const notePasskey = (value: 'held' | 'declined') => { try { localStorage.setItem(HELD, value); } catch { /* private mode: asked again next time */ } };
export const forgetPasskey = () => { try { localStorage.removeItem(HELD); } catch { /* private mode */ } };
