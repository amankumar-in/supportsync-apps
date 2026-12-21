// Breakout rooms for a host: split the people in a visit into smaller rooms, move someone, visit a room, say something
// to every room, and bring everyone back. People in different rooms cannot see or hear each other.
import { Button, Input, InputNumber, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import type { Room } from './useRoom';

export function Breakouts({ room }: { room: Room }) {
  const { breakout, actions, peers, me } = room;
  const [count, setCount] = useState(2);
  const [names, setNames] = useState<string[]>(['Room 1', 'Room 2', 'Room 3', 'Room 4', 'Room 5']);
  const [place, setPlace] = useState<Record<string, number>>({});
  const [say, setSay] = useState('');
  const everyone = [{ id: me.id, name: `${me.name} (you)` }, ...peers.map((p) => ({ id: p.id, name: p.name }))];

  if (!breakout.active) {
    const options = [{ value: -1, label: 'Main room' }, ...Array.from({ length: count }, (_, i) => ({ value: i, label: names[i] || `Room ${i + 1}` }))];
    const start = () => actions.breakoutStart(Array.from({ length: count }, (_, i) => ({ name: names[i] || `Room ${i + 1}`, seats: everyone.filter((p) => (place[p.id] ?? -1) === i).map((p) => p.id) })));
    const assigned = everyone.filter((p) => (place[p.id] ?? -1) >= 0 && (place[p.id] ?? -1) < count).length;
    return (
      <div className="vv-breakout">
        <Typography.Paragraph type="secondary">People in different rooms cannot see or hear each other. Anyone left in the main room stays together there.</Typography.Paragraph>
        <label className="vv-breakout-row"><span>Rooms</span><InputNumber min={1} max={5} value={count} onChange={(n) => setCount(n ?? 2)} aria-label="Number of rooms" /></label>
        {Array.from({ length: count }, (_, i) => <Input key={i} className="vv-breakout-name" value={names[i]} maxLength={40} aria-label={`Name of room ${i + 1}`} onChange={(e) => setNames(names.map((n, j) => (j === i ? e.target.value : n)))} />)}
        <Typography.Text strong className="vv-breakout-head">Who goes where</Typography.Text>
        {everyone.map((p) => (
          <label key={p.id} className="vv-breakout-row"><span className="vv-breakout-who">{p.name}</span>
            <Select size="small" className="vv-breakout-select" value={Math.min(place[p.id] ?? -1, count - 1)} options={options} aria-label={`Room for ${p.name}`} onChange={(v) => setPlace({ ...place, [p.id]: v })} />
          </label>
        ))}
        <Button type="primary" block disabled={!assigned} onClick={start}>Open the rooms</Button>
        {!assigned && <Typography.Text type="secondary">Put at least one person in a room first.</Typography.Text>}
      </div>
    );
  }
  const rooms = breakout.rooms ?? [];
  return (
    <div className="vv-breakout">
      <Typography.Paragraph type="secondary">You are in {breakout.mine?.name ?? 'the main room'}. Only the people in your room can see and hear you.</Typography.Paragraph>
      {rooms.map((r) => (
        <section key={r.id} className="vv-breakout-room" aria-label={r.name}>
          <div className="vv-breakout-row"><Typography.Text strong>{r.name} <Typography.Text type="secondary">{r.seats.length}</Typography.Text></Typography.Text>
            {breakout.mine?.id !== r.id && <Button size="small" onClick={() => actions.breakoutMove(me.id, r.id)}>Go to this room</Button>}
          </div>
          {r.seats.length === 0 && <Typography.Text type="secondary">Nobody here</Typography.Text>}
          {r.seats.map((p) => (
            <label key={p.id} className="vv-breakout-row"><span className="vv-breakout-who">{p.name}{p.id === me.id ? ' (you)' : ''}</span>
              <Select size="small" className="vv-breakout-select" value={r.id} options={rooms.map((x) => ({ value: x.id, label: x.name }))} aria-label={`Move ${p.name}`} onChange={(to) => actions.breakoutMove(p.id, to)} />
            </label>
          ))}
        </section>
      ))}
      <Space.Compact className="vv-breakout-say">
        <Input value={say} maxLength={300} placeholder="Say something to every room" aria-label="Message to every room" onChange={(e) => setSay(e.target.value)} onPressEnter={() => { if (say.trim()) { actions.breakoutSay(say.trim()); setSay(''); } }} />
        <Button disabled={!say.trim()} onClick={() => { actions.breakoutSay(say.trim()); setSay(''); }}>Send</Button>
      </Space.Compact>
      <Button type="primary" block onClick={() => actions.breakoutEnd()}>Bring everyone back</Button>
    </div>
  );
}
