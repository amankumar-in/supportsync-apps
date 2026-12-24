// The places the AI proposes for fields: each one is kept or left out by the sender, beside the page where it is drawn with a dashed line.
// Precedent: suggested fields of DocuSign.
import { Button } from 'antd';
import { Side } from '../../../ui/Page';
import { FIELD_LABEL } from './FieldPanel';
import type { FieldType } from './types';

export interface Proposal { id: string; signer: string; type: FieldType; page: number; x: number; y: number; w: number; h: number; label: string | null; required: boolean; at: string }

export function SuggestedFields({ list, names, colors, onKeep, onDrop, onClear }: { list: Proposal[]; names: Map<string, string>; colors: Map<string, number>; onKeep: (list: Proposal[]) => void; onDrop: (p: Proposal) => void; onClear: () => void }) {
  return (
    <Side title={`Suggested fields (${list.length})`} extra={<Button size="small" onClick={onClear}>Close</Button>}>
      <ul className="sg-people sg-offers">
        {list.map((p) => (
          <li key={p.id}>
            <span className={`ss-sig-dot ss-sig-c${colors.get(p.signer) ?? 0}`} aria-hidden />
            <span className="sg-name"><b>{p.label || FIELD_LABEL[p.type]}</b><small>{[names.get(p.signer), p.label ? FIELD_LABEL[p.type] : null, `page ${p.page}`].filter(Boolean).join(' · ')}</small><small>{p.at.length > 70 ? `${p.at.slice(0, 70)}…` : p.at}</small></span>
            <span className="sg-offer-acts"><Button size="small" onClick={() => onKeep([p])}>Add</Button><Button size="small" type="text" onClick={() => onDrop(p)}>Dismiss</Button></span>
          </li>
        ))}
      </ul>
      <Button block onClick={() => onKeep(list)}>Add all</Button>
    </Side>
  );
}
