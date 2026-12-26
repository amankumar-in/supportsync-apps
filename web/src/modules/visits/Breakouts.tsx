// Breakout rooms for a host: split the people in a visit into smaller rooms, move someone, visit a room, say something to every room, and bring everyone back, by hand or after a set time.
// People in different rooms cannot see or hear each other. Precedent: breakout rooms in Zoom, without random groups, which care groups do not need.
import { Button, Input, Select } from 'antd';
import { useState } from 'react';
import { Choose } from '../../ui/Choose';
import { Ask } from './Ask';
import type { Room } from './useRoom';

const TIMES = [{ value: 0, label: 'None' }, { value: 5, label: '5 min' }, { value: 10, label: '10 min' }, { value: 15, label: '15 min' }, { value: 20, label: '20 min' }, { value: 30, label: '30 min' }];
const COUNTS = [2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }));
export function Breakouts({ room }: { room: Room }) {
  const { breakout, actions, peers, me } = room; const [count, setCount] = useState(2); const [minutes, setMinutes] = useState(0); const [names, setNames] = useState<Record<number, string>>({}); const [place, setPlace] = useState<Record<string, number>>({}); const [say, setSay] = useState(''); const [end, setEnd] = useState(false);
  const everyone = [{ id: me.id, name: `${me.name} (you)` }, ...peers.map((p) => ({ id: p.id, name: p.name }))];
  if (!breakout.active) {
    const rooms = Array.from({ length: count }, (_, i) => names[i]?.trim() || `Room ${i + 1}`); const at = (id: string) => { const n = place[id] ?? -1; return n < count ? n : -1; }; const placed = everyone.filter((p) => at(p.id) >= 0).length;
    return (
      <div className="vv-breakout l-grid l-g16">
        <div className="vv-breakout-row is-stacked"><span>Number of rooms</span><Choose label="Number of rooms" options={COUNTS} value={count} onChange={setCount} /></div>
        {rooms.map((_, i) => <label key={i} className="vv-breakout-row"><span>Name of room {i + 1}</span><Input value={names[i] ?? `Room ${i + 1}`} maxLength={40} onChange={(e) => setNames({ ...names, [i]: e.target.value })} /></label>)}
        <h3>Assignments</h3>
        {everyone.map((p) => <label key={p.id} className="vv-breakout-row"><span>{p.name}</span><Select value={at(p.id)} options={[{ value: -1, label: 'Main room' }, ...rooms.map((name, i) => ({ value: i, label: name }))]} aria-label={`Room for ${p.name}`} onChange={(v) => setPlace({ ...place, [p.id]: v })} /></label>)}
        <div className="vv-breakout-row"><span>Timer</span><Choose label="Timer" options={TIMES} value={minutes} onChange={setMinutes} /></div>
        <Button type="primary" block disabled={!placed} onClick={() => actions.breakoutStart(rooms.map((name, i) => ({ name, seats: everyone.filter((p) => at(p.id) === i).map((p) => p.id) })), minutes)}>Open rooms</Button>
        {!placed && <p className="vv-quiet">Assign at least one person to a room.</p>}
      </div>
    );
  }
  const rooms = breakout.rooms ?? []; const send = () => { if (say.trim()) { actions.breakoutSay(say.trim()); setSay(''); } };
  return (
    <div className="vv-breakout l-grid l-g16">
      <p className="vv-quiet">Current room: {breakout.mine?.name ?? 'Main room'}</p>
      {rooms.map((r) => (
        <section key={r.id} className="vv-breakout-room" aria-label={r.name}>
          <header><h3>{r.name}</h3>{breakout.mine?.id !== r.id && <Button size="small" onClick={() => actions.breakoutMove(me.id, r.id)}>Join room</Button>}</header>
          {r.seats.length === 0 && <span className="vv-quiet">No participants</span>}
          {r.seats.map((p) => <label key={p.id} className="vv-breakout-row"><span>{p.name}{p.id === me.id ? ' (you)' : ''}</span><Select value={r.id} options={rooms.map((x) => ({ value: x.id, label: x.name }))} aria-label={`Move ${p.name}`} onChange={(to) => actions.breakoutMove(p.id, to)} /></label>)}
        </section>
      ))}
      <div className="l-flex l-g8"><Input value={say} maxLength={300} placeholder="Message to all rooms" aria-label="Message to all rooms" onChange={(e) => setSay(e.target.value)} onPressEnter={send} /><Button data-saves disabled={!say.trim()} onClick={send}>Send</Button></div>
      <Button block onClick={() => setEnd(true)}>End breakout rooms</Button>
      {end && <Ask title="End breakout rooms" ok="End breakout rooms" onClose={() => setEnd(false)} onOk={async () => { actions.breakoutEnd(); }}><p>All rooms close now and everyone returns to the main room.</p></Ask>}
    </div>
  );
}
