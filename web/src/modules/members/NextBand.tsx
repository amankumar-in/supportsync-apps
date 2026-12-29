// The next step of a case, on the band: the same step with the same button wherever it leads. On the overview it is the one thing to do now; before enrollment it also leads the places
// whose work comes after enrollment (Assessments, Care plan), so that no page tells somebody to wait without the way to go on.
import dayjs from 'dayjs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form } from 'antd';
import { useContext, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { agencyToday, dueWords, formatDate } from '../../lib/format';
import { taskHere, memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Why } from '../../platform/Why';
import { Band, Quiet, Ring } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { act } from '../cards/data';
import { cGet, type ResponseView } from '../clinical/api';
import { pagesOf, stepsOf, topicState } from '../clinical/interview/steps';
import { Ask } from '../programs/Ask';
import type { Overview } from './case';

const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');
const ICON: Record<string, IconName> = { closing: 'flag', enroll: 'ok', care_manager: 'person', coverage: 'shield', agreement: 'phone', consent: 'signature', service: 'note', contact: 'phone', reach: 'phone', authorization: 'seal' };
/** Parts of the page that a step of the server names with #, and where they stand. */
const partOf = (id: string, link: string) => (link === '#plan-forms' ? memberAddress(id, 'authorization', 'case-forms') : link === '#authorization' ? memberAddress(id, 'authorization') : memberAddress(id, 'story', 'case-details'));

/** How far a started comprehensive assessment is: topics answered of topics asked. */
export function useTopics(link: string | null | undefined): { done: number; total: number; next: string | null } | null {
  const id = /^\/forms\/responses\/([0-9a-f-]{36})/.exec(link ?? '')?.[1];
  const v = useQuery({ queryKey: ['clinical', 'response', id, 'topics'], queryFn: () => cGet<ResponseView>(`/responses/${id}`), enabled: Boolean(id) }).data;
  if (!v?.evaluation || !v.definition || v.response.form_key !== 'ecm_comprehensive_assessment') return null;
  const steps = stepsOf(v.definition, v.evaluation); const pages = pagesOf(steps); const open = pages.filter((p) => !topicState(steps, p.key, v.evaluation!).full);
  return pages.length ? { done: pages.length - open.length, total: pages.length, next: open[0] ? (typeof open[0].title === 'string' ? open[0].title : (open[0].title as { en?: string }).en ?? null) : null } : null;
}

/** The words under a next step: when it is due, in the words of a day, and what the server says of it. */
export function saidOf(s: NonNullable<Overview['lead']>, today: string): ReactNode {
    const lead = /^Urgent\. (?=Due )/.exec(s.detail ?? '')?.[0] ?? ''; const all = (s.detail ?? '').slice(lead.length); const m = /^Due (\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(all); const words = s.detail?.replace(/\b\d{4}-\d{2}-\d{2}\b/g, day); const dated = /\b\d{4}\b/.test(s.detail ?? '');
    if (!m && (!s.due || dated || words?.startsWith('Due'))) return words; const w = dueWords(m ? dayjs(m[1]).format('YYYY-MM-DD') : s.due!, today); const rest = m ? all.slice(m[0].length).replace(/^, [^.]*overdue/, '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, day) : words ? `. ${words}` : '.';
    return w.look === 'is-late' ? <>{lead}<span className="is-late">{w.words}</span>{rest}</> : `${lead}Due ${w.words === 'Today' ? 'today' : w.words}${rest}`;
}

/** The one thing to do now, from the server: a late task, else the step the records ask for. The assistant and the members list give the same answer. */
export function NextBand({ d, step: s, calm, children }: { d: Overview; step: NonNullable<Overview['lead']>; /** The pale one, where it stands among the cards of the overview. */ calm?: boolean; /** Why this step stands here, said first. */ children?: ReactNode }) {
  const { can } = useMeta(); const topics = useTopics(s.link); const [enrolling, setEnrolling] = useState(false);
  const button = s.key === 'enroll' ? can('episode.edit') && <Button type="primary" onClick={() => setEnrolling(true)}>Confirm enrollment</Button> : s.link && s.action && <>{s.also && <Link to={s.also.link}><Button>{s.also.action}</Button></Link>}<Link to={s.link.startsWith('#') ? partOf(d.member.id, s.link) : taskHere(d.member.id, s.link)}><Button type="primary">{topics && topics.done > 0 ? 'Continue' : s.action}</Button></Link></>;
  const said = saidOf(s, d.today);
  // On a member's own page: when it is due over the title, and how far it is under it.
  const quiet = useContext(Quiet); const when = quiet && s.due ? dueWords(s.due, d.today) : null; const over = when ? when.look === 'is-late' ? <span className="is-late">{when.words}</span> : `Next, due ${when.words === 'Today' ? 'today' : when.words}` : quiet ? 'Next' : undefined;
  const rest = when && typeof said === 'string' ? said.replace(/^Due [^.]*\.?\s*/, '') : when && s.detail && /^(Urgent\. )?Due /.test(s.detail) ? s.detail.replace(/^(Urgent\. )?Due [^.]*\.?\s*/, '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, day) : said;
  return <><Band calm={calm} over={over} mark={topics ? <Ring on={calm ? undefined : 'band'} done={topics.done} total={topics.total} label="Topics done" /> : <Icon name={s.tone === 'bad' ? 'late' : ICON[s.key] ?? 'clock'} size={24} />} title={s.title} actions={button}>{children && <>{children} </>}{topics && quiet ? `${topics.done} of ${topics.total} parts done` : topics?.next ? `Next topic: ${topics.next}. ` : null}{topics && quiet ? null : rest}{s.rule && <Why rule={s.rule} />}</Band>{enrolling && d.episode && <Enroll episode={d.episode} onClose={() => setEnrolling(false)} />}</>;
}

/** Confirms the enrollment with its date. */
export function Enroll({ episode, onClose }: { episode: NonNullable<Overview['episode']>; onClose: () => void }) {
  const client = useQueryClient(); const { message, modal } = App.useApp(); const suggested = episode.benefit_start_suggested ? String(episode.benefit_start_suggested).slice(0, 10) : null;
  const enroll = async (without_service?: boolean, on?: string) => {
    try { const r = await act<{ enrolled_on: string }>('confirm_enrollment', { episode_id: episode.id, without_service, on }); void message.success(`Enrolled on ${formatDate(r.enrolled_on)}.`); await client.invalidateQueries(); }
    catch (e) {
      if (e instanceof ApiError && e.code === 'no_billable_service') modal.confirm({ title: 'No billable ECM service yet', content: 'Only outreach is signed for this case. Enroll the member anyway?', okText: 'Enroll anyway', onOk: () => enroll(true) });
      else void message.error(e instanceof Error ? e.message : 'Enrollment could not be confirmed.');
    }
  };
  return (
    <Ask title="Confirm enrollment" ok="Confirm enrollment" done="Saved" onClose={onClose} initial={{ on: suggested ?? agencyToday() }} run={(v) => enroll(undefined, v.on as string)}>
      <Form.Item name="on" label="Enrollment date" extra={suggested ? `Suggested: ${formatDate(suggested)}, the first signed service.` : undefined} rules={[{ required: true, message: 'Enrollment date is required.' }]}><DateInput what="Enrollment date" max="today" /></Form.Item>
    </Ask>
  );
}
