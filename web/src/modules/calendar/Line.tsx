// On a phone one value of the form is one line, "Repeat  None", and its box shows when the line is touched
// (precedent: the new event sheet of Microsoft Outlook on a phone). Beside a calendar on a computer the box itself stands.
import { useState, type ReactNode } from 'react';
import { Icon } from '../../ui/Icon';

export function Line({ phone, label, value, under, start, children }: { phone: boolean; label: ReactNode; value?: ReactNode; under?: ReactNode; start?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(Boolean(start));
  if (!phone) return <>{children}{under}</>;
  return (
    <div className="cal-line">
      <button type="button" className="cal-line-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="cal-line-label">{label}</span>
        <span className="cal-line-value">{value}</span>
        <Icon name={open ? 'down' : 'right'} />
      </button>
      {under}
      {open && <div className="cal-line-body">{children}</div>}
    </div>
  );
}
