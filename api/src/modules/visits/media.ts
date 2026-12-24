// The media service behind a visit sits behind this small interface, so the service can be changed, or a
// self-hosted media server used, by configuration, without changing the visit screens or the stored records.
//
// "direct" is built in and needs no outside company: sound and picture travel straight between the participants'
// devices, encrypted (DTLS-SRTP), and never pass through a SupportSync server. Because each device sends to every
// other, it suits small visits. A relay (TURN) or a media server for large groups is a service that carries the
// media, so it must be on the agency's processor list with a signed agreement before a real member's visit.
import { createHmac } from 'node:crypto';

export interface IceServer { urls: string[]; username?: string; credential?: string }
export interface MediaProvider {
  key: string; label: string;
  /** mesh: every device connects to every other. sfu: every device connects to a media server. */
  topology: 'mesh' | 'sfu';
  maxParticipants: number;
  /** True when a company's servers carry the sound and picture, even encrypted. */
  carriesMedia: boolean;
  clientConfig(seatId: string, atMs: number): { iceServers: IceServer[]; relayConfigured: boolean };
  /** Set by a service that can bring a telephone call into a visit: the call instructions that put the caller in the visit's sound, and into its list as “Phone”. */
  phoneBridge?(visit: { id: string }): string;
}

const urls = (value: string | undefined) => (value ?? '').split(',').map((s) => s.trim()).filter((s) => /^(stun|turns?):/.test(s));

/** Time-limited relay sign-in (the standard shared-secret scheme a TURN server checks by itself). */
function turnCredential(secret: string, seatId: string, atMs: number): { username: string; credential: string } {
  const username = `${Math.floor(atMs / 1000) + 6 * 3600}:${seatId}`;
  return { username, credential: createHmac('sha1', secret).update(username).digest('base64') };
}

const direct: MediaProvider = {
  key: 'direct', label: 'Direct between devices', topology: 'mesh', maxParticipants: 6,
  get carriesMedia() { return urls(process.env.VISIT_TURN_URLS).length > 0; },
  clientConfig(seatId, atMs) {
    const servers: IceServer[] = [];
    const stun = urls(process.env.VISIT_STUN_URLS);
    if (stun.length) servers.push({ urls: stun });
    const turn = urls(process.env.VISIT_TURN_URLS); const secret = process.env.VISIT_TURN_SECRET?.trim();
    if (turn.length && secret) servers.push({ urls: turn, ...turnCredential(secret, seatId, atMs) });
    return { iceServers: servers, relayConfigured: turn.length > 0 && Boolean(secret) };
  },
};

const providers = new Map<string, MediaProvider>([[direct.key, direct]]);
/** A hosted or self-hosted media service registers itself here. */
export const registerMediaProvider = (provider: MediaProvider) => { providers.set(provider.key, provider); };
export const mediaProvider = (): MediaProvider => providers.get(process.env.VISIT_MEDIA_PROVIDER?.trim() || 'direct') ?? direct;
