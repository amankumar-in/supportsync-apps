// The room board ("where members are"): one box per room, waiting area or other place, with the members who have
// arrived and are there now. Front desk staff place a member when they arrive, move them when they go through to a
// room, and take them off when they leave. Refreshes by itself. Names can be shown as initials for a screen others can see.
import { MoreOutlined, ReloadOutlined, SettingOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Input, Select, Skeleton, Switch, Tag, Typography } from 'antd';
import { useState, type DragEvent } from 'react';
import { Link } from 'react-router';
import { formatClock } from '../../lib/format';
import { cal, errorText, useCalContext } from './api';
import { minutesSince, useNow } from './frontdesk/common';
import { CalPage, StatusTag } from './shared';
import { longDate } from './time';

interface BoardMember { event_id: string; member_id: string | null; name: string; start_at: string; end_at: string; type: string | null; status: string; staff: string | null; arrived_at: string | null; placed_at: string | null; booked_room_id: string | null }
interface BoardLocation { id: string; name: string; type: string; site_id: string | null; site: string | null; capacity: number | null; color: string | null; members: BoardMember[] }
interface Board { date: string; time_zone: string; locations: BoardLocation[]; unplaced: BoardMember[]; can_move: boolean; can_set_up: boolean }

const initials = (name: string) => name.split(/[\s,]+/).filter(Boolean).map((p) => p[0]!.toUpperCase()).slice(0, 3).join('');
/** How long a member has been where they are: waiting, if they have not been seen yet. */
const sinceText = (minutes: number, waiting: boolean) => (minutes < 1 ? 'just now' : `${waiting ? 'waiting ' : ''}${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`}`);
const KIND: Record<string, string> = { waiting_area: 'Waiting area', location: 'Place' };

export function RoomBoardPage() {
  const { boot } = useCalContext();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const now = useNow(30_000);
  const [site, setSite] = useState<string | undefined>();
  const [quiet, setQuiet] = useState(false);
  const [over, setOver] = useState<string | null>(null);
  const key = ['cal', 'board', site ?? 'all'];
  const { data, isPending, error, refetch, isFetching } = useQuery({ queryKey: key, queryFn: () => cal<Board>(`/api/calendar/board${site ? `?site_id=${site}` : ''}`), refetchInterval: 30_000 });
  const refresh = () => client.invalidateQueries({ queryKey: ['cal'] });

  const place = async (member: BoardMember, location: BoardLocation) => {
    try { const r = await cal<{ moved: boolean; location: string }>(`/api/calendar/board/${member.event_id}/place`, { json: { location_id: location.id } }); if (r.moved) void message.success(`${quiet ? initials(member.name) : member.name} is in ${r.location}`); await refresh(); }
    catch (e) { void message.error(errorText(e)); }
  };
  const clear = (member: BoardMember) => {
    let reason = '';
    modal.confirm({
      title: `Take ${quiet ? initials(member.name) : member.name} off the board?`, okText: 'Take off the board',
      content: (
        <div>
          <Typography.Paragraph type="secondary">Use this when the member has left or was placed by mistake. The appointment itself does not change, and this is kept in its history.</Typography.Paragraph>
          <Input maxLength={150} placeholder="Why (optional)" aria-label="Why" onChange={(e) => { reason = e.target.value; }} />
        </div>
      ),
      onOk: async () => { try { await cal(`/api/calendar/board/${member.event_id}/clear`, { json: { reason: reason || null } }); await refresh(); } catch (e) { void message.error(errorText(e)); } },
    });
  };

  const line = (member: BoardMember, here: BoardLocation | null) => {
    const others = (data?.locations ?? []).filter((l) => l.id !== here?.id);
    const since = member.placed_at ?? member.arrived_at;
    return (
      <li
        key={member.event_id} className="calb-member" draggable={data?.can_move}
        onDragStart={(e: DragEvent) => { e.dataTransfer.setData('text/plain', member.event_id); e.dataTransfer.effectAllowed = 'move'; }}
      >
        <div className="calb-member-main">
          {member.member_id && !quiet ? <Link to={`/o/member/${member.member_id}`} className="calb-name">{member.name}</Link> : <span className="calb-name">{quiet ? initials(member.name) : member.name}</span>}
          <Typography.Text type="secondary" className="calb-when">{formatClock(member.start_at)}{member.type ? ` · ${member.type}` : ''}{member.staff ? ` · ${member.staff}` : ''}</Typography.Text>
        </div>
        <div className="calb-member-side">
          <StatusTag status={member.status} />
          {since && <Typography.Text type="secondary" className={minutesSince(since, now) > 20 && member.status === 'checked_in' ? 'calb-long' : undefined}>{sinceText(minutesSince(since, now), member.status === 'checked_in')}</Typography.Text>}
          {data?.can_move && (
            <Dropdown
              trigger={['click']}
              menu={{ items: [
                ...others.map((l) => ({ key: l.id, label: `${here ? 'Move to' : 'Place in'} ${l.name}`, onClick: () => void place(member, l) })),
                ...(others.length ? [{ type: 'divider' as const }] : []),
                { key: 'clear', label: 'Take off the board', danger: true, onClick: () => clear(member) },
              ] }}
            >
              <Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Move or take off ${quiet ? initials(member.name) : member.name}`} />
            </Dropdown>
          )}
        </div>
      </li>
    );
  };
  const drop = (location: BoardLocation) => (e: DragEvent) => {
    e.preventDefault(); setOver(null);
    const id = e.dataTransfer.getData('text/plain');
    const member = [...(data?.unplaced ?? []), ...(data?.locations ?? []).flatMap((l) => l.members)].find((m) => m.event_id === id);
    if (member && !location.members.some((m) => m.event_id === id)) void place(member, location);
  };

  const here = (data?.locations ?? []).reduce((n, l) => n + l.members.length, 0) + (data?.unplaced.length ?? 0);
  return (
    <CalPage
      title="Room board" subtitle={data ? `${longDate(data.date)} · ${here === 1 ? '1 member is here' : `${here} members are here`}` : undefined} wide
      extra={<>
        {(boot?.sites.length ?? 0) > 1 && <Select allowClear className="calb-site" placeholder="Every site" aria-label="Site" value={site} onChange={setSite} options={(boot?.sites ?? []).map((s) => ({ value: s.id, label: s.name }))} />}
        <label className="calb-quiet"><Switch size="small" checked={quiet} onChange={setQuiet} aria-label="Show initials only" /> Initials only</label>
        <Button icon={<ReloadOutlined />} aria-label="Refresh" loading={isFetching} onClick={() => void refetch()} />
        {data?.can_set_up && <Link to="/o/schedule_resource"><Button icon={<SettingOutlined />}>Rooms and places</Button></Link>}
      </>}
    >
      {error ? <Alert type="error" showIcon title="The room board did not load." description={errorText(error)} action={<Button onClick={() => void refetch()}>Try again</Button>} />
        : isPending ? <Skeleton active paragraph={{ rows: 6 }} />
        : data.locations.length === 0 ? (
          <Alert
            type="info" showIcon title="No rooms or places are on the board yet"
            description="The board has one box for each room, waiting area or other place the agency lists. An administrator adds them under Rooms and resources and can leave any of them off the board."
            action={data.can_set_up ? <Link to="/o/schedule_resource"><Button type="primary">Add rooms and places</Button></Link> : undefined}
          />
        ) : (
          <div className="calb-layout">
            {data.unplaced.length > 0 && (
              <section className="calb-unplaced" aria-label="Arrived, not placed yet">
                <h2 className="calb-box-name">Arrived, not placed yet <span className="calb-count">{data.unplaced.length}</span></h2>
                <Typography.Paragraph type="secondary" className="calb-hint">{data.can_move ? 'Drag a member to a box, or use the menu on their line.' : 'These members have checked in and have no room yet.'}</Typography.Paragraph>
                <ul className="calb-list">{data.unplaced.map((m) => line(m, null))}</ul>
              </section>
            )}
            <div className="calb-grid">
              {data.locations.map((l) => {
                const full = l.capacity != null && l.capacity > 0 && l.members.length > l.capacity;
                return (
                  <section
                    key={l.id} className={`calb-box${over === l.id ? ' is-over' : ''}`} aria-label={`${l.name}, ${l.members.length} here`}
                    onDragOver={(e) => { if (data.can_move) { e.preventDefault(); if (over !== l.id) setOver(l.id); } }} onDragLeave={() => setOver((o) => (o === l.id ? null : o))} onDrop={drop(l)}
                  >
                    <header className="calb-box-head">
                      <h2 className="calb-box-name">{l.name} <span className={`calb-count${full ? ' is-full' : ''}`}>{l.members.length}{l.capacity ? ` of ${l.capacity}` : ''}</span></h2>
                      <span className="calb-box-sub">{KIND[l.type] && <Tag variant="filled">{KIND[l.type]}</Tag>}{l.site && <Typography.Text type="secondary">{l.site}</Typography.Text>}</span>
                    </header>
                    {full && <Typography.Text type="warning" className="calb-hint">More people than this room holds.</Typography.Text>}
                    {l.members.length ? <ul className="calb-list">{l.members.map((m) => line(m, l))}</ul> : <Typography.Text type="secondary" className="calb-empty">Nobody here</Typography.Text>}
                  </section>
                );
              })}
            </div>
          </div>
        )}
    </CalPage>
  );
}
