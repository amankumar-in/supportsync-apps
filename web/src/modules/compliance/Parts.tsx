// The lists of one compliance view: named at the left of the open one, with what is open counted beside each. On a phone they are one box to
// choose from. Precedent: the referral inbox (Front's shared inboxes) and Vanta's side list of a program.
import { Select } from 'antd';
import type { ReactNode } from 'react';
import { useSize } from '../../ui/size';
import '../../styles/intake.css';

export interface Part { key: string; label: string; group: string; count?: number; late?: boolean }

export function Parts({ label, value, onChange, parts, children }: { label: string; value: string; onChange: (key: string) => void; parts: Part[]; children: ReactNode }) {
  const phone = useSize() === 'phone';
  const groups = [...new Set(parts.map((p) => p.group))];
  return (
    <div className="ri-layout">
      {phone
        ? <Select className="ss-full ss-gap-bottom" aria-label={label} value={value} onChange={onChange} listHeight={400}
            options={groups.map((g) => ({ label: g, options: parts.filter((p) => p.group === g).map((p) => ({ value: p.key, label: p.count ? `${p.label} (${p.count})` : p.label })) }))} />
        : <nav className="ri-views" aria-label={label}>
            {groups.map((g) => (
              <div key={g} className="cp-group">
                <b>{g}</b>
                {parts.filter((p) => p.group === g).map((p) => (
                  <button key={p.key} type="button" className={`ri-view${value === p.key ? ' is-on' : ''}${p.late ? ' is-late' : ''}`} aria-current={value === p.key ? 'page' : undefined} onClick={() => onChange(p.key)}>
                    <span>{p.label}</span><span className="ri-count">{p.count || ''}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>}
      <section className="ri-main" aria-label={parts.find((p) => p.key === value)?.label}>{children}</section>
    </div>
  );
}
