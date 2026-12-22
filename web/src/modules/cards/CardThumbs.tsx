// The insurance card on file, as two small pictures that open full size.
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import type { DocumentRow } from '../documents/api';
import { Preview } from '../documents/files/Preview';
import { usePhoto, type MemberCard, type Side } from './data';

function Thumb({ card, side, onOpen }: { card: MemberCard; side: Side; onOpen: () => void }) {
  const { url, failed } = usePhoto(`/api/cards/coverage/${card.coverage_id}/${side}?v=${side === 'front' ? card.card_front_id : card.card_back_id}`);
  if (failed) return null;
  return <button type="button" className="cs-thumb" onClick={onOpen} aria-label={`Open ${side} of ${card.payer ?? 'insurance'} card`}>{url && <img src={url} alt="" />}</button>;
}

export function CardThumbs({ card }: { card: MemberCard }) {
  const [docs, setDocs] = useState<DocumentRow[] | null>(null);
  const [index, setIndex] = useState(0);
  const ids = [card.card_front_id, card.card_back_id].filter(Boolean) as string[];
  const open = async (i: number) => { const got = await Promise.all(ids.map((id) => api<{ document: DocumentRow } | DocumentRow>(`/api/documents/${id}`).then((r) => ('document' in r ? r.document : r) as DocumentRow))); setIndex(i); setDocs(got); };
  return (
    <div className="cs-thumbs">
      <Thumb card={card} side="front" onOpen={() => void open(0)} />
      {card.card_back_id && <Thumb card={card} side="back" onOpen={() => void open(1)} />}
      {card.taken_on && <span className="cs-thumbs-date">Card photo {formatDate(card.taken_on)}</span>}
      {docs && <Preview docs={docs} index={index} onIndex={setIndex} onClose={() => setDocs(null)} />}
    </div>
  );
}
