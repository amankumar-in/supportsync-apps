// My Work: the home screen for care managers, clinicians and intake coordinators (research appendix A, CM-S01 and
// CM-100; requirements TASK-221 to TASK-232; screen-precedents.md "Home: Care manager" and "Home: Intake coordinator").
// One prioritized list with section headers, each queue's count beside its name (the benchmark EHR's clinical
// dashboard queue strip; Epic In Basket folders), a preview pane with the actions CM-S01 names (open case, complete,
// log attempt, start note, snooze with reason, hand to backup), and a calendar strip for the week on desktop.
import { CalendarOutlined, CheckOutlined, ClockCircleOutlined, FileTextOutlined, PhoneOutlined, RightOutlined, SwapOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Input, Modal, Skeleton, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import '../styles/mywork.css';

type Row = Record<string, string | null | boolean | number>;
interface Work {
  today: string; monthStart: string; weekStart: string; caseload: number;
  sections: { tasks: Row[]; clocks: Row[]; acknowledge: Row[]; responses: Row[]; noContact: Row[]; consents: Row[]; authorizations: Row[] };
  week: Row[];
}
type Key = keyof Work['sections'];
interface Item { key: string; section: Key; title: string; who: string | null; when: string | null; tone: 'bad' | 'warn' | null; tag: string | null; row: Row }

const SECTIONS: Array<{ key: Key; label: string; empty: string }> = [
  { key: 'tasks', label: 'Due today and overdue', empty: 'No tasks due today.' },
  { key: 'clocks', label: 'Clocks at risk', empty: 'No deadline within 3 days.' },
  { key: 'acknowledge', label: 'Assignments to acknowledge', empty: 'No new assignments waiting.' },
  { key: 'responses', label: 'Member responses to verify', empty: 'No member responses waiting.' },
  { key: 'noContact', label: 'No contact this month', empty: 'Every member has been contacted this month.' },
  { key: 'consents', label: 'Consents expiring', empty: 'No consent ends in the next 30 days.' },
  { key: 'authorizations', label: 'Authorizations ending', empty: 'No authorization ends in the next 30 days.' },
];
const LABELS: Record<string, string> = { LAW: 'Law', DHCS: 'DHCS', PLAN: 'Plan', AGENCY: 'Agency', NOT_CONFIRMED: 'Not confirmed' };
const name = (r: Row, privacy: boolean) => {
  const first = String(r.first_name ?? '').replace(/^ZZ[A-Z]+ /, '');
  const last = String(r.last_name ?? '');
  if (!first && !last) return null;
  return privacy ? `${first.charAt(0)}. ${last.charAt(0)}.` : `${last}, ${first}`;
};

export function MyWork() {
  const { meta } = useMeta();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [privacy, setPrivacy] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [snooze, setSnooze] = useState<Item | null>(null);
  const [reason, setReason] = useState('');
  const work = useQuery({ queryKey: ['home', 'my-work'], queryFn: () => api<Work>('/api/home/my-work'), refetchInterval: 60_000 });
  if (work.isPending) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (work.error || !work.data) return <Alert type="error" showIcon title="My Work could not be loaded." action={<Button size="small" onClick={() => void work.refetch()}>Try again</Button>} />;
  const w = work.data;
  const today = w.today;
  const items = (key: Key): Item[] => w.sections[key].map((r) => {
    const who = name(r, privacy);
    switch (key) {
      case 'tasks': return { key: `t:${r.id}`, section: key, title: String(r.subject), who, when: String(r.due_date), tone: String(r.due_date) < today ? 'bad' : null, tag: String(r.due_date) < today ? 'Overdue' : 'Today', row: r };
      case 'clocks': return { key: `c:${r.id}`, section: key, title: String(r.title), who, when: String(r.due_date), tone: String(r.due_date) < today ? 'bad' : 'warn', tag: r.confirmed ? LABELS[String(r.label)] ?? String(r.label ?? '') : 'Not confirmed', row: r };
      case 'acknowledge': return { key: `a:${r.id}`, section: key, title: `${String(r.number)}: ${r.origin === 'plan_assignment_file' ? 'plan assignment' : 'referral'}`, who: privacy ? who : `${String(r.last_name ?? '')}, ${String(r.first_name ?? '')}`, when: r.acknowledge_by ? String(r.acknowledge_by) : null, tone: r.acknowledge_by && String(r.acknowledge_by) < today ? 'bad' : null, tag: r.acknowledge_by ? 'Acknowledge by' : 'Received', row: r };
      case 'responses': return { key: `r:${r.id}`, section: key, title: String(r.title), who, when: String(r.responded_on), tone: null, tag: 'Member reported, not verified', row: r };
      case 'noContact': return { key: `n:${r.episode_id}`, section: key, title: r.last_contact_on ? `Last contact ${dayjs(String(r.last_contact_on)).format('MMM D')}` : 'No contact yet', who, when: null, tone: null, tag: null, row: r };
      case 'consents': return { key: `s:${r.id}`, section: key, title: 'Consent ends', who, when: String(r.expires_on), tone: 'warn', tag: null, row: r };
      default: return { key: `u:${r.id}`, section: key, title: `Authorization ${String(r.number ?? '')} ends`, who, when: String(r.end_date), tone: dayjs(String(r.end_date)).diff(dayjs(today), 'day') <= 7 ? 'bad' : dayjs(String(r.end_date)).diff(dayjs(today), 'day') <= 14 ? 'warn' : null, tag: null, row: r };
    }
  });
  const all = SECTIONS.flatMap((s) => items(s.key));
  const open = all.find((i) => i.key === openKey) ?? null;
  const refresh = () => void work.refetch();

  const complete = async (i: Item) => {
    try { await api(`/api/o/task/${String(i.row.id)}`, { method: 'PATCH', json: { status: 'done' } }); void message.success('Completed'); setOpenKey(null); refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not complete.'); }
  };
  const handToBackup = async (i: Item) => {
    const episodeId = i.row.episode_id ? String(i.row.episode_id) : null;
    if (!episodeId) { void message.info('This task is not on an episode, so it has no backup. Reassign it from the task.'); return; }
    try {
      const ep = await api<{ backup_care_manager_id?: string | null }>(`/api/o/episode/${episodeId}`);
      if (!ep.backup_care_manager_id) { void message.info('No backup care manager is set on this episode.'); return; }
      await api(`/api/o/task/${String(i.row.id)}`, { method: 'PATCH', json: { assignee_id: ep.backup_care_manager_id } });
      void message.success('Handed to the backup'); setOpenKey(null); refresh();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not hand it over.'); }
  };
  const doSnooze = async () => {
    if (!snooze || reason.trim().length < 3) return;
    try {
      await api(`/api/tasks/${String(snooze.row.id)}/comments`, { json: { body: `Snoozed to tomorrow: ${reason.trim()}` } });
      await api(`/api/o/task/${String(snooze.row.id)}`, { method: 'PATCH', json: { due_date: dayjs(today).add(1, 'day').format('YYYY-MM-DD') } });
      void message.success('Snoozed to tomorrow'); setSnooze(null); setReason(''); refresh();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not snooze.'); }
  };
  const memberOf = (i: Item) => (i.row.member_id ? String(i.row.member_id) : null);
  const caseLink = (i: Item) => (i.row.episode_id ? `/o/episode/${String(i.row.episode_id)}` : i.section === 'acknowledge' ? `/o/referral/${String(i.row.id)}` : memberOf(i) ? `/o/member/${memberOf(i)}` : null);

  const days = Array.from({ length: 7 }, (_, n) => dayjs(w.weekStart).add(n, 'day'));
  return (
    <div className="mw">
      <div className="mw-strip" role="navigation" aria-label="Queues">
        {SECTIONS.map((s) => (
          <a key={s.key} href={`#mw-${s.key}`} className={`mw-queue${w.sections[s.key].length ? '' : ' is-empty'}`}>
            <span>{s.label}</span><span className={`mw-count${s.key === 'tasks' && w.sections.tasks.some((r) => String(r.due_date) < today) ? ' is-bad' : ''}`}>{w.sections[s.key].length}</span>
          </a>
        ))}
        <span className="mw-strip-end">
          <Typography.Text type="secondary">{w.caseload} {w.caseload === 1 ? 'member' : 'members'} on your caseload</Typography.Text>
          <Button size="small" type={privacy ? 'primary' : 'default'} onClick={() => setPrivacy(!privacy)} aria-pressed={privacy}>{privacy ? 'Privacy on: initials' : 'Privacy mode'}</Button>
        </span>
      </div>

      <div className="mw-week" aria-label="This week">
        {days.map((d) => {
          const list = w.week.filter((e) => dayjs(String(e.start_at)).format('YYYY-MM-DD') === d.format('YYYY-MM-DD'));
          return (
            <Link key={d.toString()} to={`/calendar?date=${d.format('YYYY-MM-DD')}`} className={`mw-day${d.format('YYYY-MM-DD') === today ? ' is-today' : ''}`}>
              <span className="mw-day-name">{d.format('ddd D')}</span>
              {list.slice(0, 3).map((e) => <span key={String(e.id)} className="mw-appt">{dayjs(String(e.start_at)).format('h:mm')} {privacy ? '' : name(e, false)?.split(',')[0] ?? String(e.title ?? '')}</span>)}
              {list.length > 3 && <span className="mw-more">+{list.length - 3} more</span>}
              {list.length === 0 && <span className="mw-none">No visits</span>}
            </Link>
          );
        })}
      </div>

      <div className={`mw-body${open ? ' has-preview' : ''}`}>
        <div className="mw-list">
          {SECTIONS.map((s) => {
            const list = items(s.key);
            return (
              <section key={s.key} id={`mw-${s.key}`} className="mw-section" aria-label={s.label}>
                <Typography.Text className="mw-section-title">{s.label} <span className="mw-section-count">{list.length}</span></Typography.Text>
                {list.length === 0 ? <Typography.Text type="secondary" className="mw-empty">{s.empty}</Typography.Text> : list.map((i) => (
                  <button key={i.key} type="button" className={`mw-row${openKey === i.key ? ' is-open' : ''}`} onClick={() => setOpenKey(openKey === i.key ? null : i.key)}>
                    <span className="mw-row-main"><span className="mw-row-title">{i.title}</span>{i.who && <span className="mw-row-who">{i.who}</span>}</span>
                    {i.tag && <Tag className="mw-tag" color={i.tone === 'bad' ? 'red' : i.tone === 'warn' ? 'gold' : undefined}>{i.tag}</Tag>}
                    {i.when && <span className={`mw-when${i.tone === 'bad' ? ' is-bad' : ''}`}>{dayjs(i.when).format('MMM D')}</span>}
                    <RightOutlined className="mw-chev" aria-hidden />
                  </button>
                ))}
              </section>
            );
          })}
          {all.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing needs you right now." />}
        </div>
        {open && (
          <aside className="mw-preview" aria-label="Details">
            <Typography.Text type="secondary">{SECTIONS.find((s) => s.key === open.section)?.label}</Typography.Text>
            <Typography.Title level={5} className="mw-preview-title">{open.title}</Typography.Title>
            {open.who && <Typography.Paragraph>{open.who}</Typography.Paragraph>}
            {open.when && <Typography.Paragraph type={open.tone === 'bad' ? 'danger' : undefined}><ClockCircleOutlined /> {dayjs(open.when).format('dddd, MMMM D')}</Typography.Paragraph>}
            {open.section === 'clocks' && <Typography.Paragraph type="secondary">{String(open.row.clock ?? '')}{open.row.confirmed ? '' : '. This deadline is not confirmed; it is a reminder, not a rule.'}</Typography.Paragraph>}
            <Space wrap>
              {caseLink(open) && <Button type="primary" onClick={() => navigate(caseLink(open)!)}>Open case</Button>}
              {open.section === 'tasks' && <Button icon={<CheckOutlined />} onClick={() => void complete(open)}>Complete</Button>}
              {open.section === 'clocks' && open.row.task_id && <Button onClick={() => navigate(`/tasks?task=${String(open.row.task_id)}`)}>Open the step</Button>}
              {memberOf(open) && <Button icon={<PhoneOutlined />} onClick={() => navigate(`/notes/new?member=${memberOf(open)}&quick=attempt`)}>Log attempt</Button>}
              {memberOf(open) && <Button icon={<FileTextOutlined />} onClick={() => navigate(`/notes/new?member=${memberOf(open)}`)}>Start note</Button>}
              {open.section === 'tasks' && <Button icon={<CalendarOutlined />} onClick={() => setSnooze(open)}>Snooze</Button>}
              {open.section === 'tasks' && <Button icon={<SwapOutlined />} onClick={() => void handToBackup(open)}>Hand to backup</Button>}
            </Space>
          </aside>
        )}
      </div>
      <Modal open={Boolean(snooze)} title="Snooze to tomorrow" okText="Snooze" onOk={() => void doSnooze()} okButtonProps={{ disabled: reason.trim().length < 3 }} onCancel={() => { setSnooze(null); setReason(''); }} destroyOnHidden>
        <Typography.Paragraph type="secondary">The reason is added to the task so the team can see why it moved.</Typography.Paragraph>
        <Input.TextArea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it can wait until tomorrow" maxLength={500} aria-label="Reason" />
      </Modal>
      <Typography.Paragraph type="secondary" className="mw-foot">{meta.user.name.split(' ')[0]}, this list shows only members you lead or back up{['intake_coordinator', 'supervisor', 'agency_admin'].includes(meta.role.key) ? ', and new referrals nobody has taken' : ''}.</Typography.Paragraph>
    </div>
  );
}
