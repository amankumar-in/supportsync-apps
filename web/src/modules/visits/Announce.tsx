// Says aloud, to a screen reader only, what others in the visit see happen: somebody arrives or leaves, waits to be let in, or raises a hand.
// Precedent: Zoom's screen reader alerts. Requirement: TELE-016.
import { useEffect, useRef, useState } from 'react';
import type { VisitStrings } from './strings';
import type { RoomPeer, WaitingPerson } from './useRoom';

type Said = { peers: Map<string, { name: string; hand: boolean }>; waiting: Set<string> };
export function Announce({ peers, waiting, t }: { peers: RoomPeer[]; waiting: WaitingPerson[]; t: VisitStrings }) {
  const before = useRef<Said | null>(null); const [words, setWords] = useState('');
  useEffect(() => {
    const now: Said = { peers: new Map(peers.map((p) => [p.id, { name: p.name, hand: p.hand !== null }])), waiting: new Set(waiting.map((w) => w.id)) };
    const was = before.current; before.current = now; if (!was) return;
    const said = [
      ...waiting.filter((w) => !was.waiting.has(w.id)).map((w) => t.atDoor(w.name)),
      ...[...now.peers].filter(([id]) => !was.peers.has(id)).map(([, p]) => t.arrived(p.name)),
      ...[...was.peers].filter(([id]) => !now.peers.has(id)).map(([, p]) => t.gone(p.name)),
      ...[...now.peers].filter(([id, p]) => p.hand && was.peers.get(id)?.hand === false).map(([, p]) => t.handUp(p.name)),
    ];
    if (said.length) setWords(said.join('. '));
  }, [peers, waiting, t]);
  return <p className="ss-sr-only" role="status">{words}</p>;
}
