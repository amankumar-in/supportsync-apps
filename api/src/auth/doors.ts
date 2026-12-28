// The places one account opens, each by its own name, and what each still asks this sign-in for: the choice after signing in, the account menu and the passkey step.
// It only tells. Every route still checks its own access with the same rules (requireMember, requireOperator), and nothing opens because of an answer from here.
// Precedents: Hex's "Choose your workspace", Slack's list of workspaces after signing in.
import { queryAs } from '../db/client.js';
import { across } from '../db/scope.js';
import { dayIn } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import { platformInfo } from '../modules/platform-console/tenant-info.js';
import { policyHere, secondStepLacks } from '../modules/platform-console/two-step.js';
import { type Fact, factOf, mayChangeWays, onlyFor, signInLacks, usedPasskey, waysOf, worksHere } from './devices.js';
import { placesOf, type Place } from './places.js';

export interface Door { place: Place; agency_id?: string; name?: string; /** What the person is there. */ role?: string; /** SupportSync's own sales workspace. */ company?: boolean; asks: 'passkey' | 'second' | 'sso' | null }
interface Who { id: string; twoFactorEnabled?: boolean | null }
interface Work { id: string; name: string; settings: Record<string, unknown>; timezone: string; role: string; admin: boolean; ends: string | null }

const worksAt = async (userId: string): Promise<Work[]> => (await queryAs<Work>('sign-in', `select a.id, a.name, a.settings, a.timezone, r.name as role, m.access_ends_on::text as ends,
    held_permissions(m.agency_id, m.user_id) && array['setup.customize', 'setup.users', 'setup.roles', 'setup.agency'] as admin
  from membership m join agency a on a.id = m.agency_id join role r on r.id = m.role_id where m.user_id = $1 and m.status = 'active' and a.status <> 'closed' order by m.created_at`, [userId])).filter((w) => !w.ends || w.ends >= dayIn(w.timezone, now()));
/** The same question as in lib/context.ts, asked before the person goes there. */
const lacksAt = async (w: Work, user: Who, fact: Fact) => signInLacks(await policyHere(w), w.admin, user.id, fact, user.twoFactorEnabled === true, w.id);
const SAID = { passkey_needed: 'passkey', sso_confirm: 'passkey', two_step_required: 'second', sso_needed: 'sso', sso_elsewhere: 'sso' } as const;

/** The answer is about one person's own places over all their agencies, so it is asked on the way of signing in. */
export const doorsOf = (user: Who, sessionId: string): Promise<Door[]> => across('sign-in', () => doors(user, sessionId));
async function doors(user: Who, sessionId: string): Promise<Door[]> {
  const fact = await factOf(sessionId); const only = onlyFor(fact); const places = only ? ['staff' as const] : await placesOf(user.id); const found: Door[] = [];
  for (const place of places) {
    if (place === 'member') found.push({ place, asks: null });
    else if (place === 'console') found.push({ place, asks: !(await secondStepLacks(user.id, sessionId)) ? null : (await waysOf(user.id)).passkeys ? 'passkey' : 'second' });
    else {
      const works = (await worksAt(user.id)).filter((w) => !only || w.id === only);
      for (const w of works) { const lacks = await lacksAt(w, user, fact); found.push({ place, agency_id: w.id, name: w.name, role: w.role, ...(platformInfo(w).company ? { company: true } : {}), asks: lacks ? SAID[lacks.code] : null }); }
      // Closed or ended: the agency app says so in words.
      if (!works.length) found.push({ place, asks: null });
    }
  }
  return found;
}

/** What the step before one place is: use the passkey, add the first one, add one that stays on a device, or nothing. `path` is the page the person was going to. */
export const stepBefore = (user: Who, sessionId: string, path: string, agencyId: string | null) => across('sign-in', () => step(user, sessionId, path, agencyId));
async function step(user: Who, sessionId: string, path: string, agencyId: string | null) {
  const fact = await factOf(sessionId); const ways = await waysOf(user.id); const console = /^\/console([/?]|$)/.test(path); const works = await worksAt(user.id); const work = console ? undefined : works.find((w) => w.id === agencyId) ?? works[0];
  const lacks = console ? await secondStepLacks(user.id, sessionId) : work ? await lacksAt(work, user, fact) : null; const free = await mayChangeWays({ id: sessionId, userId: user.id }) === null;
  const policy = work ? await policyHere(work) : null; const oneDevice = Boolean(lacks && work?.admin && policy?.adminDeviceKeys);
  const what = !lacks ? null : ways.passkeys && !usedPasskey(fact) ? 'use' as const : free ? 'add' as const : 'ask' as const;
  const instead = lacks ? (await doors(user, sessionId)).find((d) => !d.asks && (console ? d.place !== 'console' : d.agency_id !== work?.id)) : undefined;
  const keys = what === 'use' ? await queryAs<{ name: string | null; added: Date; synced: boolean }>('sign-in', `select name, created_at as added, device_type <> 'singleDevice' as synced from passkey where user_id = $1 order by created_at desc`, [user.id]) : [];
  return { step: what, console, place: work?.name ?? null, by_work: fact.method === 'sso', keys, one_device: oneDevice,
    /** An authenticator app opens this place too. */ app_allowed: what === 'add' && !ways.app && (console || policy?.passwordSignIn === true) && fact.method !== 'sso',
    /** A passkey is offered to somebody with a place in an agency. */ passkeys: !console || await worksHere(user.id), instead: instead ?? null };
}
