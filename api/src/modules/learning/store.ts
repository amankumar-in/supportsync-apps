// The learning site's own tables. The content is SupportSync's and the same for every agency; what a person watched and finished is the person's own.
// Neither belongs to an agency, so they are read only by the way named "learning" (db/scope.ts) and every question about a person names that person.
import { queryAs, transaction } from '../../db/client.js';
import { across } from '../../db/scope.js';
import { registerDdl } from '../../platform/ddl.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { presign, storageReady } from './r2.js';
import { grade, isWatched, merge, type Question, type Range } from './rules.js';

registerDdl(
  `create table if not exists learning_video (id text primary key, data jsonb not null, updated_at timestamptz not null default now(), updated_by text)`,
  `create table if not exists learning_set (id text primary key, kind text not null check (kind in ('course', 'path')), position int not null default 0, data jsonb not null, updated_at timestamptz not null default now(), updated_by text)`,
  `create table if not exists learning_progress (user_id text not null references "user"(id) on delete cascade, video_id text not null, version int not null, position real not null default 0, ranges jsonb not null default '[]', watched_at timestamptz, quiz_at timestamptz, updated_at timestamptz not null default now(), primary key (user_id, video_id))`,
  `create table if not exists learning_record (user_id text not null references "user"(id) on delete cascade, video_id text not null, version int not null, title text not null, answers jsonb, finished_at timestamptz not null default now(), primary key (user_id, video_id, version))`,
);


export interface Video {
  title: string; description: string; section: string; roles: string[]; version: number; hidden: boolean; seconds: number; extraFor: string | null; welcome: boolean;
  video: string; poster: string; captions: string; outcomes: Record<string, string[]> | null; steps: Record<string, string[]> | null; practice: unknown[]; questions: Question[];
}
export interface SetData { title: string; description: string; roles: string[]; lessons?: string[]; steps?: Array<{ title: string; lessons: string[] }> }
interface Seed { roles: Record<string, string>; videos: Array<Video & { id: string }>; sets: Array<SetData & { id: string; kind: 'course' | 'path' }> }

/** On a new database the library is read once from the bucket. After that the pages are where it is changed. */
let seeding: Promise<void> | null = null;
export function seedOnce(): Promise<void> {
  seeding ??= (async () => {
    if ((await queryAs('learning', `select 1 from learning_video limit 1`)).length || !storageReady()) return;
    const answer = await fetch(presign('GET', 'seed/content.json'));
    if (!answer.ok) return;
    const seed = await answer.json() as Seed;
    await across('learning', () => transaction(async (run) => {
      for (const { id, ...data } of seed.videos) await run(`insert into learning_video (id, data) values ($1, $2) on conflict do nothing`, [id, JSON.stringify(data)]);
      for (const [position, { id, kind, ...data }] of seed.sets.entries()) await run(`insert into learning_set (id, kind, position, data) values ($1, $2, $3, $4) on conflict do nothing`, [id, kind, position, JSON.stringify(data)]);
    }));
  })().finally(() => { seeding = null; });
  return seeding;
}

interface Row { id: string; data: Video }
const videoRow = async (id: string): Promise<Video> => {
  const [row] = await queryAs<Row>('learning', `select id, data from learning_video where id = $1`, [id]);
  if (!row) throw notFound('Video');
  return row.data;
};

/** Everything a signed-in person's pages need. Right answers and hidden videos go only to who edits. */
export async function library(userId: string, editor: boolean) {
  await seedOnce();
  const [videos, sets, progress, finished] = await Promise.all([
    queryAs<Row>('learning', `select id, data from learning_video order by id`),
    queryAs<{ id: string; kind: string; data: SetData }>('learning', `select id, kind, data from learning_set order by position, id`),
    queryAs<{ video_id: string; version: number; position: number; watched_at: string | null; quiz_at: string | null; updated_at: string }>('learning', `select video_id, version, position, watched_at, quiz_at, updated_at from learning_progress where user_id = $1`, [userId]),
    queryAs<{ video_id: string; version: number; title: string; finished_at: string }>('learning', `select video_id, version, title, finished_at from learning_record where user_id = $1 order by finished_at`, [userId]),
  ]);
  return {
    videos: videos.filter((v) => editor || !v.data.hidden).map(({ id, data }) => ({
      id, ...data,
      poster: storageReady() && data.poster ? presign('GET', data.poster) : null,
      ...(editor ? { posterKey: data.poster } : { video: undefined, questions: data.questions.map((x) => ({ q: x.q, a: x.a.map((a) => ({ t: a.t })) })) }),
    })),
    sets: sets.map((s) => ({ id: s.id, kind: s.kind, ...s.data })),
    progress: progress.map((p) => ({ video: p.video_id, version: p.version, position: p.position, watched: Boolean(p.watched_at), quiz: Boolean(p.quiz_at), at: p.updated_at })),
    finished: finished.map((f) => ({ video: f.video_id, version: f.version, title: f.title, at: f.finished_at })),
  };
}

export async function playAddress(id: string, editor: boolean): Promise<{ url: string }> {
  const video = await videoRow(id);
  if (video.hidden && !editor) throw notFound('Video');
  return { url: presign('GET', video.video) };
}

/** A lesson is finished when its video is watched and, where it has questions, they were answered right. The record keeps the version it was finished at. */
async function finish(userId: string, id: string, video: Video, answers: number[] | null): Promise<boolean> {
  const [p] = await queryAs<{ watched_at: string | null; quiz_at: string | null }>('learning', `select watched_at, quiz_at from learning_progress where user_id = $1 and video_id = $2 and version = $3`, [userId, id, video.version]);
  if (!p?.watched_at || (video.questions.length && !p.quiz_at)) return false;
  await queryAs('learning', `insert into learning_record (user_id, video_id, version, title, answers) values ($1, $2, $3, $4, $5) on conflict do nothing`, [userId, id, video.version, video.title, answers ? JSON.stringify(answers) : null]);
  return true;
}

/** The row of this person for the current version of the video. A new version starts the watching over; the old record stays. */
async function progressRow(userId: string, id: string, version: number) {
  await queryAs('learning', `insert into learning_progress (user_id, video_id, version) values ($1, $2, $3) on conflict (user_id, video_id) do update set version = excluded.version, position = 0, ranges = '[]', watched_at = null, quiz_at = null where learning_progress.version <> excluded.version`, [userId, id, version]);
  return (await queryAs<{ ranges: Range[]; watched_at: string | null }>('learning', `select ranges, watched_at from learning_progress where user_id = $1 and video_id = $2`, [userId, id]))[0]!;
}

export async function saveProgress(userId: string, id: string, position: number, ranges: Range[]) {
  const video = await videoRow(id);
  const row = await progressRow(userId, id, video.version);
  const merged = merge([...row.ranges, ...ranges], video.seconds);
  const watched = Boolean(row.watched_at) || isWatched(merged, video.seconds);
  await queryAs('learning', `update learning_progress set position = $3, ranges = $4, watched_at = coalesce(watched_at, case when $5 then now() end), updated_at = now() where user_id = $1 and video_id = $2`,
    [userId, id, Math.min(position, video.seconds), JSON.stringify(merged), watched]);
  return { watched, finished: await finish(userId, id, video, null) };
}

export async function answerQuiz(userId: string, id: string, answers: number[]) {
  const video = await videoRow(id);
  if (!video.questions.length) throw badRequest('This lesson has no questions.');
  const result = grade(video.questions, answers);
  await progressRow(userId, id, video.version);
  if (result.passed) await queryAs('learning', `update learning_progress set quiz_at = now(), updated_at = now() where user_id = $1 and video_id = $2`, [userId, id]);
  return { ...result, finished: result.passed && await finish(userId, id, video, answers) };
}

export async function saveVideo(id: string, data: Video, by: string) {
  await queryAs('learning', `insert into learning_video (id, data, updated_by) values ($1, $2, $3) on conflict (id) do update set data = excluded.data, updated_at = now(), updated_by = excluded.updated_by`, [id, JSON.stringify(data), by]);
}
export async function removeVideo(id: string) {
  await queryAs('learning', `delete from learning_video where id = $1`, [id]);
}
export async function saveSet(id: string, kind: 'course' | 'path', data: SetData, by: string) {
  await queryAs('learning', `insert into learning_set (id, kind, position, data, updated_by) values ($1, $2, (select coalesce(max(position), 0) + 1 from learning_set), $3, $4) on conflict (id) do update set data = excluded.data, updated_at = now(), updated_by = excluded.updated_by`, [id, kind, JSON.stringify(data), by]);
}
export async function orderSets(ids: string[]) {
  await queryAs('learning', `update learning_set s set position = o.n from unnest($1::text[]) with ordinality o(id, n) where s.id = o.id`, [ids]);
}
export async function removeSet(id: string) {
  await queryAs('learning', `delete from learning_set where id = $1`, [id]);
}

/** Who has used the learning site, for SupportSync's own administrators. */
export async function people() {
  return queryAs('learning', `select u.id, u.name, u.email,
      (select string_agg(distinct a.name, ', ') from membership m join agency a on a.id = m.agency_id where m.user_id = u.id and m.status = 'active') as agencies,
      count(p.video_id) filter (where p.watched_at is not null)::int as watched,
      (select count(distinct r.video_id)::int from learning_record r where r.user_id = u.id) as finished,
      max(p.updated_at) as last_at
    from learning_progress p join "user" u on u.id = p.user_id group by u.id, u.name, u.email order by max(p.updated_at) desc`);
}
