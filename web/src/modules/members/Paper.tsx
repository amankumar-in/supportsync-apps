// An open note, assessment or care plan of a member stands in the frame of that member: the places at the left, the member on top, and beside them the page itself. From any of them every other place
// is one press away, and the way back never needs guessing. The page keeps its own head (ui/Page.tsx, Head), which in here is its short name, one gray line and its buttons.
// Precedents on Mobbin (2026-12-28): a note of a contact in HubSpot and in Attio, both with the person still beside it.
import { Skeleton } from 'antd';
import { useMemo, type ReactNode } from 'react';
import { memberAddress, MEMBER_PLACES, type MemberPlace } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { PlacesAround } from '../../platform/Places';
import { InPaper, Page } from '../../ui/Page';
import { MemberCrisis } from '../crisis/CrisisMark';
import { extrasFor, layoutFor, useTabsLeftOut } from '../registry';
import { holdWays, saidName } from './Head';
import { MemberTop } from './Top';
import '../../styles/member.css';
import '../../styles/places.css';

/** `memberId` is empty on a page that is about nobody (a group's note): then, and for whoever may not open the member, the page stands by itself as before. */
export function MemberPaper({ memberId, place, className, bar, children }: { memberId: string | null | undefined; place: MemberPlace; className?: string; /** A form that is filled in keeps the member's bar of the app on a phone, with search and the bell, as the member's other pages do. */ bar?: boolean; children: ReactNode }) {
  const { object, can } = useMeta(); const q = useRecord('member', memberId && can('member.view') ? String(memberId) : undefined); const member = q.data; const def = object('member'); const leftOut = useTabsLeftOut('member', member);
  // The places that this person's role opens, as on the member's own page.
  const places = useMemo(() => {
    if (!def || !member) return []; const keys = new Set(['details', 'history', 'activity', ...extrasFor('member').flatMap((fn) => fn(member, def, can).tabs ?? []).map((t) => String(t.key)), ...(def.related ?? []).filter((r) => can(`${r.object}.view`)).map((r) => `rel-${r.object}-${r.field}`)]);
    return (layoutFor('member') ?? []).filter((g) => g.tabs.some((k) => keys.has(k) && !leftOut.includes(k)));
  }, [def, member, can, leftOut]);
  if (!memberId || !can('member.view') || q.error) return <Page cards className={className}>{children}</Page>;
  const name = member ? saidName(member) ?? String(member._name ?? 'Member') : ''; const back = { to: memberAddress(String(memberId), place), label: MEMBER_PLACES[place], above: [{ to: '/o/member', label: 'Members' }, { to: memberAddress(String(memberId)), label: name || 'Member' }] };
  return (
    <div className={['ss-page pg-open pg-cards rc-placed is-paper', className].filter(Boolean).join(' ')}>
      <PlacesAround object="member" record={member} places={places} at={place} name={name}
        top={(at) => (member ? <MemberTop paper={!bar} member={member} at={{ ...at, place: MEMBER_PLACES[place], first: false, back, menu: [] }} /> : <Skeleton active avatar paragraph={{ rows: 1 }} title={false} />)}
        banner={member && <MemberCrisis memberId={member.id} name={String(member.preferred_name || member.first_name || '')} hold={member.safety_hold ? holdWays(member) : null} />}>
        <InPaper value>{children}</InPaper>
      </PlacesAround>
    </div>
  );
}
