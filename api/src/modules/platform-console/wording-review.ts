// Who read the Spanish of the product (COMP-013). The words of the member website stand in the code; a part a member relies on for their rights is shown in Spanish at a real agency only after a named person read exactly those words.
// The console shows both languages side by side and records the reader. A changed word has another fingerprint, so the part waits again and members read it in English meanwhile. Precedent: reviewer sign-off in translation management.
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(`create table if not exists wording_review (id uuid primary key default gen_random_uuid(), part text not null, fingerprint text not null, words jsonb not null, reviewer text not null, qualification text not null, reviewed_on date not null,
    recorded_by text not null, recorded_by_name text not null, recorded_at timestamptz not null, ended_at timestamptz)`,
  `create unique index if not exists wording_review_now on wording_review (part) where ended_at is null`);

export const PARTS = { rights: 'Records requests and grievances' } as const;
export type Part = keyof typeof PARTS;
export interface Review { part: Part; fingerprint: string; reviewer: string; qualification: string; reviewed_on: string; recorded_by_name: string; recorded_at: Date }
export const currentReviews = () => query<Review>(`select part, fingerprint, reviewer, qualification, reviewed_on::text as reviewed_on, recorded_by_name, recorded_at from wording_review where ended_at is null`);
export const approvedWords = async (part: Part): Promise<string | null> => (await query<{ fingerprint: string }>(`select fingerprint from wording_review where part = $1 and ended_at is null`, [part]))[0]?.fingerprint ?? null;
export async function recordReview(by: { id: string; name: string }, r: { part: Part; fingerprint: string; words: Array<{ key: string; en: string; es: string }>; reviewer: string; qualification: string; reviewed_on: string }): Promise<void> {
  await transaction(async (q) => {
    await q(`update wording_review set ended_at = $2 where part = $1 and ended_at is null`, [r.part, now()]);
    await q(`insert into wording_review (part, fingerprint, words, reviewer, qualification, reviewed_on, recorded_by, recorded_by_name, recorded_at) values ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9)`, [r.part, r.fingerprint, JSON.stringify(r.words), r.reviewer, r.qualification, r.reviewed_on, by.id, by.name, now()]);
  });
}
