// A passkey works only at the address it was made for. The server knows ours, so at an agency's own address members sign in with their password.
import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { OWN_ADDRESS } from '../config';
export const passkeysHere = () => !OWN_ADDRESS && browserSupportsWebAuthn();
