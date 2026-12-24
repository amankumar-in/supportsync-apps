// Who else has this record open, beside its title. Precedent: Notion and Google Docs.
import { Avatar, Popover } from 'antd';
import { useViewers } from '../lib/live';
import { useMeta } from '../lib/meta';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
export function Viewers() {
  const people = useViewers(); const { meta } = useMeta(); if (!people.length) return null; const words = (v: { name: string; editing: boolean }) => `${v.name} is ${v.editing ? 'editing' : 'viewing'}`;
  return (
    <Popover trigger={['click', 'hover']} placement="bottom" content={<ul className="sh-viewers-list">{people.map((v) => <li key={v.id}>{words(v)}</li>)}</ul>}>
      <button type="button" className="sh-viewers" aria-label={people.map(words).join(', ')}>
        {people.slice(0, 3).map((v) => <Avatar key={v.id} size={24} src={meta.people.find((p) => p.id === v.id)?.image ?? undefined} className={v.editing ? 'is-editing' : undefined}>{initials(v.name)}</Avatar>)}{people.length > 3 && <span>+{people.length - 3}</span>}
      </button>
    </Popover>
  );
}
