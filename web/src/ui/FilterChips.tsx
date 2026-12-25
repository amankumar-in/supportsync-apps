// The filters of a money list, as words in one line under the status choices (Stripe's invoice list): each names what it narrows,
// says its value once it is set, and is taken off by its own cross.
import { Popover } from 'antd';
import type { ReactNode } from 'react';
import { w } from '../lib/own-words';
import { Icon } from './Icon';

export interface Chip { key: string; name: string; /** What it is set to, in words. */ said?: string | null; control: ReactNode; clear: () => void }

export function FilterChips({ chips }: { chips: Chip[] }) {
  return chips.map((c) => (
    <span key={c.key} className={c.said ? 'ls-pick is-set' : 'ls-pick'}>
      <Popover trigger="click" placement="bottomLeft" content={<div className="ls-pick-body">{c.control}</div>}>
        <button type="button">{!c.said && <Icon name="plus" size={12} />}<span>{c.said ? <>{w(c.name)}: <b>{c.said}</b></> : w(c.name)}</span></button>
      </Popover>
      {c.said ? <button type="button" aria-label={`Remove filter ${w(c.name)}`} onClick={c.clear}><Icon name="close" size={12} /></button> : null}
    </span>
  ));
}
