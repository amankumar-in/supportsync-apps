// The media service behind a visit sits behind this small interface, so the service can be changed, or a
// self-hosted media server used, by configuration, without changing the visit screens or the stored records.
//
// "direct" is built in and needs no outside company: sound and picture travel straight between the participants'
// devices, encrypted (DTLS-SRTP), and never pass through a SupportSync server. Because each device sends to every
// other, it suits small visits. A relay (TURN) or a media server for large groups is a service that carries the
// media, so it must be on the agency's processor list with a signed agreement before a real member's visit.
import { createHmac } from 'node:crypto';
import { now } from '../../lib/clock.js';

export interface IceServer { urls: string[]; username?: string; credential?: string }
export interface MediaProvider {
  key: string; label: string;
  /** mesh: every device connects to every other. sfu: every device connects to a media server. */
  topology: 'mesh' | 'sfu';
  maxParticipants: number;
  /** True when a company's servers carry the sound and picture, even encrypted. */
  carriesMedia: boolean;
  clientConfig(seatId: string, atMs: number): { iceServers: IceServer[]; relayConfigured: boolean };
  /** Media server only: the address and a pass, good for ten minutes, for one person who is in the visit. Nobody in the waiting room gets one. */
  pass?(visitId: string, seatId: string, atMs: number): { url: string; token: string };
  /** Media server only: takes one person out of the visit's sound and picture, or everybody. */
  drop?(visitId: string, seatId?: string): Promise<void>;
  /** Media server only: mutes somebody who has no screen of their own, or lets them be heard again. */
  mute?(visitId: string, seatId: string, on: boolean): Promise<void>;
  /** Set by a service that can bring a telephone call into a visit: the call instructions that put the caller of this seat in the visit's sound. */
  phoneBridge?(visit: { id: string }, seatId: string, statusUrl: string): string;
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

// LiveKit, an open source media server that runs on our own machine (docs/setup/video-media-server.md). Each device sends its sound and picture once,
// to the server, which passes them on: that is what lets 50 people meet. Who may receive a person's sound and picture is told to the server by that
// person's own device, from the list the visit room gives it (web/src/modules/visits/sfu.ts), so the waiting room and breakout rooms hold here too.
const set = (key: string) => process.env[key]?.trim() || null;
const b64 = (value: string | Buffer) => Buffer.from(value).toString('base64url');
/** A signed pass in the form the media server reads (a JSON web token). */
export function mediaToken(key: string, secret: string, claims: Record<string, unknown>, atMs: number, seconds: number): string {
  const at = Math.floor(atMs / 1000); const body = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify({ iss: key, nbf: at - 30, exp: at + seconds, ...claims }))}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
const MAX_PEOPLE = 60;
const attr = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function livekit(): MediaProvider | null {
  const url = set('LIVEKIT_URL'); const key = set('LIVEKIT_API_KEY'); const secret = set('LIVEKIT_API_SECRET');
  if (!url || !key || !secret) return null;
  const sip = set('LIVEKIT_SIP_HOST'); const sipUser = set('LIVEKIT_SIP_USER'); const sipPassword = set('LIVEKIT_SIP_PASSWORD');
  const ask = async (method: string, room: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const answer = await fetch(`${(set('LIVEKIT_API_URL') ?? url.replace(/^ws/, 'http')).replace(/\/$/, '')}/twirp/livekit.RoomService/${method}`, { method: 'POST', signal: AbortSignal.timeout(8000), body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${mediaToken(key, secret, { video: { roomAdmin: true, roomCreate: true, room } }, now().getTime(), 60)}` } });
    // Nobody is there any more: what was asked for is already so.
    if (answer.status === 404) return {};
    if (!answer.ok) throw new Error(`The media server answered ${answer.status}.`);
    return (await answer.json()) as Record<string, unknown>;
  };
  // A caller has a name of the media server's own; the seat stands in the caller's details.
  const seatIn = async (visitId: string, seatId: string) => ((await ask('ListParticipants', visitId, { room: visitId })) as { participants?: Array<{ identity: string; attributes?: Record<string, string>; tracks?: Array<{ sid: string }> }> }).participants?.filter((p) => p.identity === seatId || p.attributes?.seat === seatId) ?? [];
  return {
    key: 'livekit', label: 'Media server', topology: 'sfu', maxParticipants: Math.min(200, Math.max(2, Number(set('VISIT_MAX_PARTICIPANTS')) || MAX_PEOPLE)), carriesMedia: true,
    // The server itself is the relay on networks that let nothing else through.
    clientConfig: (seatId, atMs) => ({ ...direct.clientConfig(seatId, atMs), relayConfigured: true }),
    pass: (visitId, seatId, atMs) => ({ url, token: mediaToken(key, secret, { sub: seatId, video: { room: visitId, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false } }, atMs, 600) }),
    async drop(visitId, seatId) {
      if (!seatId) { await ask('DeleteRoom', visitId, { room: visitId }); return; }
      for (const p of await seatIn(visitId, seatId)) await ask('RemoveParticipant', visitId, { room: visitId, identity: p.identity });
    },
    async mute(visitId, seatId, on) { for (const p of await seatIn(visitId, seatId)) for (const track of p.tracks ?? []) await ask('MutePublishedTrack', visitId, { room: visitId, identity: p.identity, track_sid: track.sid, muted: on });
    },
    ...(sip ? { phoneBridge: (visit: { id: string }, seatId: string, statusUrl: string) => `<Dial timeLimit="14400"><Sip statusCallbackEvent="answered completed" statusCallbackMethod="POST" statusCallback="${attr(statusUrl)}"${sipUser && sipPassword ? ` username="${attr(sipUser)}" password="${attr(sipPassword)}"` : ''}>${attr(`sip:${visit.id}@${sip};transport=tcp?X-Seat=${seatId}`)}</Sip></Dial>` } : {}),
  };
}

const providers = new Map<string, MediaProvider>([[direct.key, direct]]);
/** A hosted or self-hosted media service registers itself here. */
export const registerMediaProvider = (provider: MediaProvider) => { providers.set(provider.key, provider); };
export const mediaProvider = (): MediaProvider => { const want = set('VISIT_MEDIA_PROVIDER') ?? 'direct'; return (want === 'livekit' ? livekit() : providers.get(want)) ?? direct; };
