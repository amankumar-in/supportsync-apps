// The member website talks only to /api/portal. It never sends an agency header: the server works out whose app this is
// from the sign-in. When a helper helps several people, the chosen person travels in a header.
import { API_URL } from '../config';
import { activityHeader } from '../lib/activity';
import { noteClosed } from '../lib/closed';
import { nobody, serverBack } from '../lib/connection';
import { keepTyped } from '../lib/typed';
import { once } from '../lib/once';
import { hearSpanish } from '../lib/spanish';
import { hearSupport } from '../lib/support';

export class PortalError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

/** The language the screen is set to. Every request says so, and the server answers in it. */
let screenLanguage: 'en' | 'es' = 'en';
export const setScreenLanguage = (lang: 'en' | 'es') => { screenLanguage = lang; };
const standing = () => ({ ...activityHeader(), 'x-language': screenLanguage, ...(actingMember ? { 'x-portal-member': actingMember } : {}), ...(place ? { 'x-portal-account': place } : {}) });

/** Which organization's pages are open, for a person with an account at more than one. */
let place: string | null = sessionStorage.getItem('ss-portal-place');
export const atPlace = (id: string) => { place = id; sessionStorage.setItem('ss-portal-place', id); };
let actingMember: string | null = sessionStorage.getItem('ss-portal-member');
export const acting = { get: () => actingMember, set: (id: string | null) => { actingMember = id; if (id) sessionStorage.setItem('ss-portal-member', id); else sessionStorage.removeItem('ss-portal-member'); } };

/** The "confirm it is you" dialog (prove.tsx) while the website is open. A step refused until then is sent again after it. */
let prover: ((strong: boolean) => Promise<boolean>) | null = null;
// Several requests of one page are refused together: they wait on one dialog.
let asking: Promise<boolean> | null = null;
export const setProver = (ask: (strong: boolean) => Promise<boolean>) => { prover = (strong) => (asking ??= ask(strong).finally(() => { asking = null; })); return () => { prover = null; }; };
async function sendingAgain(send: () => Promise<Response>, asks = true): Promise<Response> {
  const response = await send();
  if (response.status !== 403 || !prover || !asks) return response;
  const body = await response.clone().json().catch(() => null);
  // `strong`: a texted code will not do (changing how one is reached or signs in).
  const strong = body?.code === 'prove_again_strong';
  return (strong || body?.code === 'prove_again') && await prover(strong) ? send() : response;
}

/** `quiet`: a question beside the page's own (a note for a visit) never opens the "confirm it is you" dialog; refused, it simply has no answer. */
type Init = { method?: string; json?: unknown; form?: FormData; headers?: Record<string, string>; quiet?: boolean };
export function papi<T>(path: string, init: Init = {}): Promise<T> {
  const method = init.method ?? (init.json !== undefined ? 'POST' : 'GET'); if (method === 'GET') return send<T>(path, init);
  // A file carries a key of its own, so that it waits for a new version like every save.
  if (init.form) return send<T>(path, { ...init, headers: { ...init.headers, 'x-request-key': crypto.randomUUID() } });
  return once(`${method} ${path} ${place ?? ''} ${actingMember ?? ''} ${JSON.stringify(init.json ?? null)}`, (key) => send<T>(path, { ...init, headers: { ...init.headers, 'x-request-key': key } }));
}
async function send<T>(path: string, init: Init): Promise<T> {
  let response: Response;
  try {
    response = await sendingAgain(() => fetch(`${API_URL}${path}`, {
      credentials: 'include', method: init.method ?? (init.json !== undefined || init.form ? 'POST' : 'GET'),
      headers: { ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}), ...standing(), ...init.headers },
      body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
    }), !init.quiet);
  } catch { throw new PortalError(0, 'offline', ''); }
  hearSpanish(response); hearSupport(response);
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) { noteClosed(response.status, body); if (response.status === 401 && !path.startsWith('/api/auth')) { await keepTyped(); window.dispatchEvent(new Event('supportsync:my-ended')); } throw new PortalError(response.status, body?.code ?? 'error', body?.message ?? ''); }
  return body as T;
}

export async function portalDownload(path: string): Promise<void> {
  const response = await sendingAgain(() => fetch(`${API_URL}${path}`, { credentials: 'include', headers: standing() }));
  if (!response.ok) { const body = await response.json().catch(() => null); throw new PortalError(response.status, body?.code ?? 'error', body?.message ?? ''); }
  const header = response.headers.get('content-disposition') ?? '';
  const name = /filename\*=UTF-8''([^;]+)/.exec(header)?.[1];
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url; link.download = name ? decodeURIComponent(name) : 'document'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** A file kept in the page for showing it; the caller lets the address go when it leaves. */
export async function portalFile(path: string): Promise<{ url: string; type: string }> {
  const response = await sendingAgain(() => fetch(`${API_URL}${path}`, { credentials: 'include', headers: standing() }));
  if (!response.ok) { const body = await response.json().catch(() => null); throw new PortalError(response.status, body?.code ?? 'error', body?.message ?? ''); }
  const blob = await response.blob();
  return { url: URL.createObjectURL(blob), type: blob.type };
}

/** Whose website this is before anyone signs in. The address of a link names the agency; this device remembers it for the next visit. */
export interface Face { slug: string; name: string | null; phone: string | null; logo: string | null; logo_named?: boolean; color: string | null }
const FACE = 'ss-portal-agency'; const ofAddress = () => new URLSearchParams(window.location.search).get('agency');
// Remembered while the page stays open: signing in moves to an address that no longer names the agency. Kept on the device only once the agency is known.
let named = ofAddress();
export const agencyHint = { get: () => { named = ofAddress() ?? named; return named ?? localStorage.getItem(FACE); }, set: (slug: string | undefined) => { if (slug) localStorage.setItem(FACE, slug); } };
/** Leaving quickly replaces this page in the history, so the Back button does not return to it. */

export interface Person { member_id: string; name: string; self: boolean; scopes: string[]; grant_id: string | null }
export interface Me {
  typed_key?: string; read_only?: boolean;
  places?: Array<{ id: string; name: string }>;
  place?: string;
  confirm_contact?: boolean;
  welcome_text?: string | null;
  terms_due?: boolean;
  privacy_notice?: string | null;
  signed_in: boolean; nothing: boolean; name: string; message?: string; waiting?: boolean; kind?: 'member' | 'helper'; lang?: 'en' | 'es';
  agency?: { slug?: string; timezone?: string; logo?: string | null; logo_named?: boolean; name: string; phone: string | null; color: string | null; icon?: string | null }; people: Person[]; acting: { member_id: string; name: string; self: boolean; scopes: string[] } | null;
  rights_spanish?: boolean; response_time_text?: string; refills?: boolean; labels?: Record<string, string>; is_adult?: boolean | null; billing?: boolean;
}
export interface Todo { shows?: 'address' | 'phone' | 'email' | 'privacy_notice' | null; id: string; source: 'todo'; kind: 'answer' | 'upload' | 'confirm' | 'rsvp' | 'review'; title: string; detail: string | null; question: string | null; not_translated: boolean; due_on: string | null; status: string; return_reason: string | null; only_you: boolean; sent: { text: string | null; choice: string | null; file_name: string | null; category: UploadCategory | null; at: string | null } | null; known?: string | null }
export type UploadCategory = 'id' | 'insurance' | 'income' | 'directive' | 'other';
export interface ToSign { id: string; source: 'sign'; title: string; due_on: string | null; needs_staff: boolean; /** The signer asked to sign on paper. */ paper?: boolean }
export interface FormItem { id: string; source: 'form'; title: string; due_on: string | null; can_open: boolean }
export interface Appointment { id: string; start: string; end: string; time_zone: string; with_name: string | null; with_role: string | null; kind_name: string | null; offered?: boolean; again?: boolean; join_soon?: boolean; how: string | null; where: string | null; video_link: string | null; /** The address and link are held back until the person shows again that it is them. */ place_locked?: boolean; video_here?: boolean; can_check_in?: boolean; arrived?: boolean; response: 'confirmed' | 'declined' | 'no_reply'; waiting_for_approval: boolean; sign_first: 'telehealth_video' | 'telehealth_audio' | null; past: boolean; can_confirm: boolean; can_ask: boolean; earlier?: 'can' | 'waiting' | null; prepare?: boolean; prep?: string | null; prep_in_english?: boolean }
export interface Home { todos: Todo[]; waiting: Todo[]; sent: Todo[]; toSign: ToSign[]; forms: FormItem[]; nextAppointment: Appointment | null; appointmentsAvailable: boolean; offerTexts?: boolean; visitsToAnswer: number; news?: Array<{ kind: 'message' | 'document' | 'result'; id: string; at: string; n: number; name: string }>; unread: number; newResults: number; balance: number }
export interface Message { id: string; from_team: boolean; name: string; role: string | null; body: string; at: string; unread: boolean; files: Array<{ id: string; name: string }> }
export interface Doc { id: string; name: string; signed: boolean; date: string; size: number; is_new: boolean; only_you: boolean }
export interface MyReferral { id: string; service: string; organization: string | null; sent_on: string; status: 'sent' | 'accepted' | 'declined' | 'completed' | 'closed' }
export interface CarePlan { referrals?: MyReferral[]; available: boolean; shared: boolean; summary?: string | null; in_your_words?: string | null; strengths?: string | null; review_due?: string | null; goals?: Array<{ id: string; goal: string; in_your_words: string | null; status: string | null; target_date: string | null; progress: number | null; actions: Array<{ id: string; told: boolean; what: string; who: string | null; how_often: string | null; due: string | null; status: string | null }> }> }
export interface CareTeam { office: { name: string; phone: string | null } | null; people: Array<{ name: string; role: string | null; phone: string | null; lead: boolean }> }
/** `own`: the agency's translation, which goes before the website's built-in word. */
export interface Choice { value: string; label: string; own?: boolean }
export interface MyConsent { id: string; type: string; name: string; status: string; signed_on: string | null; ends_on: string | null; ended_on: string | null; signed_by: string | null; answers: Array<{ question: string; answer: string }>; recipient: string | null; copy_id: string | null; can_stop: 'now' | 'sign' | null; revocation_waiting: boolean; translated: boolean }
export interface MyConsents { language_help?: string | null; consents: MyConsent[]; electronic: { on: boolean; since: string | null; terms: { title: string; body: string } | null } }
export interface Profile { address_private?: boolean; checking: string[]; declined: string | null; name: string; date_of_birth: string | null; preferred_name: string | null; pronouns: string | null; phone: string | null; email: string | null; street: string | null; unit: string | null; city: string | null; state: string | null; zip: string | null; mailing_street: string | null; mailing_unit: string | null; mailing_city: string | null; mailing_state: string | null; mailing_zip: string | null; emergency: { first_name: string; last_name: string; relationship: string | null; phone: string | null } | null; choices: { pronouns: Choice[]; relationships: Choice[] } }
export interface Prefs { notices: Array<{ key: string; label: string; text: boolean; email: boolean }>; discreet: boolean; calls_voicemail: boolean; texts: boolean; email: boolean; mail: boolean; quiet_start: string | null; quiet_end: string | null; app_language: 'en' | 'es'; spoken_language: string; languages: Choice[]; phone_on_file: string | null; email_on_file: string | null; text_topics: string[]; /** The agency has a texting agreement the member can sign. */ text_form: boolean; safe_number: string | null; unsafe_to_text: boolean }
export interface Helper { id: string; name: string; relationship: string | null; can_see_words: string[]; ends_on: string | null }
export interface RecordsRequest { id: string; number: string; kind: string; stage: string; requested_on: string; due_on: string | null; done_on: string | null; in_documents: boolean; some_withheld: boolean; second_review: 'can_ask' | 'asked' | 'decided' | null; correction: 'accepted' | 'can_disagree' | 'answered' | null; /** The answer to a request to limit sharing. */ limit: 'agreed' | 'declined' | 'ended' | null; /** What was asked, in the member's own words, for such a request. */ asked?: string | null }
export interface Grievance { id: string; number: string; appeal: boolean; filed_on: string; words: string; stage: string; answered_on: string | null; answer: string | null; can_appeal: boolean; plan: { name: string | null; phone: string | null; sent_on: string | null } | null; hearing_by: string | null; letters: Array<{ title: string; on: string; body: string }> }
export interface HealthMed { id: string; name: string; dose: string | null; how_often: string | null; how_taken: string | null; own_words?: boolean; route: string | null; as_needed: boolean; why: string | null; prescriber: string | null; pharmacy: string | null; on_hold: boolean; refill_asked_at: string | null }
export interface HealthResult { id: string; test: string; value: string; unit: string | null; range: string | null; flag: string; corrected: boolean; day: string | null; comment: string | null; is_new: boolean }
export interface HealthScore { form_id: string; name: string; explain: string; explain_in_english: boolean; history: Array<{ id: string; day: string; value: number }> }
export interface Health { available: boolean; scores?: HealthScore[]; medications?: HealthMed[]; results?: HealthResult[]; allergies?: Array<{ id: string; name: string; reaction: string | null }>; conditions?: Array<{ id: string; name: string }> | null; no_known_allergies?: boolean; vaccines?: Array<{ id: string; vaccine: string; given_on: string | null; next_due: string | null }> }

/** A file sent with a bar that shows how far it is. The browser's own fetch cannot say that, so this uses XMLHttpRequest. */
export function papiUpload<T>(path: string, form: FormData, onProgress: (percent: number) => void, key: string = crypto.randomUUID(), tries = 0): Promise<T> {
  // Nobody answered because a new version starts: the same file, with its key, goes again when it runs.
  const again = async (error: PortalError) => { if (tries < 5 && await serverBack()) return papiUpload<T>(path, form, onProgress, key, tries + 1); throw error; };
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `${API_URL}${path}`);
    request.withCredentials = true;
    for (const [name, value] of Object.entries({ ...standing(), 'x-request-key': key })) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100)); };
    request.onerror = () => { again(new PortalError(0, 'offline', '')).then(resolve, reject); };
    request.onload = () => {
      let body: { code?: string; message?: string } | null = null;
      try { body = JSON.parse(request.responseText); } catch { body = null; }
      if (request.status >= 200 && request.status < 300) resolve(body as T);
      else if ([502, 503, 504].includes(request.status) && !body) again(new PortalError(request.status, 'error', '')).then(resolve, reject);
      else reject(new PortalError(request.status, body?.code ?? 'error', body?.message ?? ''));
    };
    request.send(form);
  });
}

/** A file sent in pieces. Each piece that arrives is kept, so after a dropped connection only the rest is sent, also when the
 *  person presses Send again later (PORT-091). `start` is where the upload is opened; the answer is the upload that now holds it. */
export async function uploadPieces(start: string, file: File, onProgress: (percent: number) => void): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const { upload, received, piece } = await papi<{ upload: string; received: number; piece: number }>(start, { json: { name: file.name, size: bytes.length, sha256 } });
  const put = async (at: number) => {
    let response: Response;
    try { response = await fetch(`${API_URL}/api/portal/uploads/${upload}?at=${at}`, { method: 'PUT', credentials: 'include', headers: { 'content-type': 'application/octet-stream', ...standing() }, body: bytes.slice(at, at + piece) }); }
    catch { throw new PortalError(0, 'offline', ''); }
    if (nobody(response)) throw new PortalError(0, 'offline', ''); // The server is being replaced: the same piece goes again.
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new PortalError(response.status, body?.code ?? 'error', body?.message ?? '');
    return body as { received: number };
  };
  let at = received; let failed = 0;
  while (at < bytes.length) {
    onProgress(Math.round((at / bytes.length) * 100));
    try { at = (await put(at)).received; failed = 0; }
    catch (error) {
      // A weak signal comes and goes: wait a little and try the same piece again before giving up.
      if ((error as PortalError).status !== 0 || ++failed > 4) throw error;
      await new Promise((again) => setTimeout(again, failed * 1500));
    }
  }
  onProgress(100);
  return upload;
}

export async function sendInPieces(todoId: string | null, file: File, category: string, onProgress: (percent: number) => void): Promise<void> {
  const upload = await uploadPieces(todoId ? `/api/portal/todos/${todoId}/uploads` : '/api/portal/documents/uploads', file, onProgress);
  await papi(`/api/portal/uploads/${upload}/finish`, { json: { category } });
}
