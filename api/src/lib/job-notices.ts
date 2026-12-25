// What a job finds for many records at once reaches a person as one notice with the count and a link to the list, not as one each.
// Only work of a job is held, for a few seconds; what somebody does on a screen tells at once, and so does anything urgent.
import { inAgency } from '../db/scope.js';
import { fromJob, once, onStop, outsideJob, type Job } from './jobs.js';

export interface HeldNotice {
  agencyId: string; userId: string;
  /** Notices of one kind are counted together: the event, or a name of its own. */
  kind: string; title: string; body?: string | null; link?: string | null;
  /** Tells this one on its own, when there are only a few. */
  send: () => Promise<unknown>;
  /** Tells the one line that stands for all of them. */
  sum: (title: string, body: string | null, link: string) => Promise<unknown>;
  /** "12 new tasks for you", for this kind. */
  words: (n: number) => string;
}
const FEW = 3;
const held = new Map<string, HeldNotice[]>(); let timer: Job | null = null;

/** Whether the notice was taken, to be told when the job has found the rest. */
export function hold(notice: HeldNotice): boolean {
  if (!fromJob()) return false;
  const key = `${notice.agencyId}|${notice.userId}|${notice.kind}`; held.set(key, [...(held.get(key) ?? []), notice]);
  timer?.stop(); timer = once(flushNotices, 3000);
  return true;
}

/** The page that lists them: the one they all open, else the list of that kind of record, else the person's notifications. */
function listOf(notices: HeldNotice[]): string {
  const lists = new Set(notices.map((n) => (n.link ?? '').replace(/^\/(o\/task|tasks)\b.*$/, '/tasks').replace(/^\/billing\/follow-up\/.*$/, '/billing/follow-up').replace(/^\/o\/(\w+)\/[0-9a-f-]{36}.*$/, '/o/$1')));
  const [only] = [...lists]; return lists.size === 1 && only && !only.startsWith('/o/member') ? only : '/notifications';
}
/** The numbers of the records, so that somebody looking for one still finds it in the notice. */
const numbers = (notices: HeldNotice[]) => [...new Set(notices.flatMap((n) => n.title.match(/\b[A-Z]{2,5}-\d{3,}\b/g) ?? []))].join(', ').slice(0, 1500);

export async function flushNotices(): Promise<void> {
  timer?.stop(); timer = null; const all = [...held.values()]; held.clear();
  await outsideJob(async () => {
    for (const notices of all) {
      // The job that found these has ended, so their agency is named again.
      try {
        await inAgency(notices[0]!.agencyId, async () => {
          if (notices.length <= FEW) for (const n of notices) await n.send();
          else await notices[0]!.sum(notices[0]!.words(notices.length), numbers(notices) || null, listOf(notices));
        });
      } catch (error) { console.error('A summary of notices failed', error); }
    }
  });
}
onStop(flushNotices);
