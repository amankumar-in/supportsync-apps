// One conversation in a list, the same row on every size (after Rover's inbox on a phone and Gorgias in a wide list): the person's face,
// name and time; the subject with how it stands at its right end; the last message in one line. A fourth line only for what is out of the ordinary. Red only where a reply is late or somebody is in danger.
import { ClockCircleOutlined, LockOutlined, PaperClipOutlined } from '@ant-design/icons';
import { Checkbox, Tag } from 'antd';
import dayjs from 'dayjs';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { channelIcon } from './Bits';
import { CHANNEL_LABELS, shortWhen, slaText, type Thread } from './data';

const some = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
/** How long somebody has waited, in words. */
function waited(since: string): string { const min = Math.max(1, dayjs().diff(since, 'minute')); return min < 60 ? `${min} min` : min < 1440 ? some(Math.floor(min / 60), 'hour') : some(Math.floor(min / 1440), 'day'); }

export function ThreadRow({ t, active, cursor, selected, onOpen, onSelect, selectable, owner = true }: {
  t: Thread; active: boolean; cursor: boolean; selected: boolean; onOpen: () => void; onSelect: (checked: boolean, shift: boolean) => void;
  /** Whether the row offers its tick: always in a wide list, on a phone only while rows are being chosen. */ selectable: boolean;
  /** Whose conversation it is; left out in a list of one's own. */ owner?: boolean;
}) {
  const who = t.person_name ?? t.external_address ?? (t.member_name ? 'Staff discussion' : 'No contact');
  const clock = slaText(t.sla); const late = Boolean(t.late);
  // How it stands, at the right end of the subject: one thing, the most pressing.
  const state = t.status === 'closed' ? <span className="msg-row-state">Closed</span>
    : t.snoozed ? <span className="msg-row-state"><ClockCircleOutlined /> Snoozed</span>
    : t.waiting_since ? <span className={late ? 'msg-row-state is-late' : clock?.color === 'warning' ? 'msg-row-state is-soon' : 'msg-row-state'}>{clock && clock.color !== 'default' ? clock.text : `Needs reply, ${waited(t.waiting_since)}`}</span>
    : t.status === 'pending' ? <span className="msg-row-state">Waiting, {waited(t.last_message_at ?? t.created_at)}</span> : null;
  const more = Boolean(t.crisis || t.escalated_at || t.priority === 'urgent' || t.priority === 'high' || (t.channel && t.channel !== 'secure') || t.tags?.length || t.has_attachments || owner);
  return (
    <li className={`msg-row ${active ? 'msg-row-active' : ''} ${cursor ? 'msg-row-cursor' : ''} ${t.unread ? 'msg-row-unread' : ''} ${t.crisis ? 'msg-row-crisis' : ''}`} data-thread={t.id}>
      {selectable && <Checkbox className="msg-row-check" checked={selected} onClick={(e) => e.stopPropagation()} onChange={(e) => onSelect(e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)} aria-label={`Select ${t.subject}`} />}
      <button type="button" className="msg-row-button" onClick={onOpen} aria-current={active ? 'true' : undefined}>
        <Face name={t.person_name ?? (t.member_name && !t.external_address ? t.member_name : '')} />
        <span className="msg-row-text">
          <span className="msg-row-top">
            <span className="msg-row-who">{t.unread ? <span className="msg-dot" aria-label="Unread" /> : null}{who}{t.member_name ? <span className="msg-quiet"> {t.person_name ? 'for' : 'about'} {t.member_name}</span> : null}</span>
            <time className="msg-row-time" dateTime={t.last_message_at ?? t.created_at}>{shortWhen(t.last_message_at ?? t.created_at)}</time>
          </span>
          <span className="msg-row-line"><span className="msg-row-subject">{t.subject}</span>{state}</span>
          <span className="msg-row-preview">{t.sensitive ? <><LockOutlined /> Sensitive</> : t.last_preview ?? 'No messages yet'}</span>
          {more && <span className="msg-row-tags">
            {t.crisis ? <Tag color="red" variant="solid" icon={<Icon name="warning" size={12} />}>{t.crisis}</Tag> : null}
            {t.escalated_at ? <Tag color="red" variant="filled">Escalated</Tag> : null}
            {t.priority === 'urgent' ? <Tag color="red" variant="filled">Urgent</Tag> : t.priority === 'high' ? <Tag color="orange" variant="filled">High</Tag> : null}
            {t.channel && t.channel !== 'secure' && <span className="msg-row-channel">{channelIcon(t.channel)} {CHANNEL_LABELS[t.channel] ?? ''}</span>}
            {(t.tags ?? []).slice(0, 2).map((tag) => <Tag key={tag} variant="outlined">{tag}</Tag>)}
            {t.has_attachments ? <PaperClipOutlined aria-label="Has attachments" /> : null}
            {owner && <span className="msg-row-owner">{t.assignee_name ?? t.queue_name ?? 'Unassigned'}</span>}
          </span>}
        </span>
      </button>
    </li>
  );
}
