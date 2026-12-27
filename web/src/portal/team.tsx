import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { formatPhone } from '../lib/format';
import { Face } from '../ui/Face';
import { Icon } from '../ui/Icon';
import { papi, type CareTeam } from './api';
import { usePortal } from './context';

/** Who looks after this person, with faces: the people the care plan page names, and the office's number to call. */
export function CareTeamTile({ lead, write }: { lead?: boolean; write?: ReactNode }) {
  const { t } = usePortal();
  const team = useQuery({ queryKey: ['portal-care-team'], queryFn: () => papi<CareTeam>('/api/portal/care-team') }).data;
  if (!team?.people.length && !team?.office?.phone && !write) return null;
  const call = team?.office?.phone && <a href={`tel:${team.office.phone}`} className="pt-link"><Icon name="phone" size={20} /> {t.callUs(formatPhone(team.office.phone))}</a>;
  // On a day with nothing to do, the people who care for this person carry the page: large, each with their part, and the two ways to reach them (Headspace Care, One Medical).
  if (lead) return (
    <section className="pt-tile pt-team">
      <h2>{t.team}</h2>
      <div className="pt-team-body">
        {Boolean(team?.people.length) && <ul className="pt-people">{team!.people.map((x) => <li key={x.name + (x.role ?? '')} className="pt-person"><Face name={x.name} size="head" /><strong>{x.name}</strong>{x.role && <span>{x.role}</span>}</li>)}</ul>}
        <div className="pt-team-reach">{write}{team?.office?.phone && <a href={`tel:${team.office.phone}`}><Button size="large" icon={<Icon name="phone" />}>{t.callUs(formatPhone(team.office.phone))}</Button></a>}</div>
      </div>
    </section>
  );
  return (
    <section className="pt-tile">
      <h2>{t.team}</h2>
      <ul className="l-list">{team?.people.map((x) => <li key={x.name + (x.role ?? '')} className="pt-person-row l-flex l-mid l-g12"><Face name={x.name} size="head" /><span className="pt-row-words"><strong>{x.name}</strong>{x.role && <span>{x.role}</span>}</span></li>)}</ul>
      {call}
    </section>
  );
}
