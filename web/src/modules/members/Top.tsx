// The first line of a member, the same on every place: who this is, the two ways to reach them, and Add. Everything else about the person stands in the sheet that opens on the name.
// What may stand here, how high it is, and what gives way first: docs/design-rules.md, section 15. Precedents, looked at on Mobbin on 2026-12-28: a person in Attio and a customer of Shopify on
// a phone (the name with one line, round signs at the right, the place under it), a client of Jobber on a computer.
import { useQueryClient } from '@tanstack/react-query';
import { Button, Drawer, Menu, Popover } from 'antd';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useSearchParams } from 'react-router';
import { later } from '../../lib/ahead';
import { allergyName, allergyWords } from '../../lib/allergy-words';
import { agencyToday, count, formatDate, formatPhone } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { dialOf, phoneNotes } from '../../lib/phone-note';
import { useRecord } from '../../lib/records';
import { named } from '../../lib/trail';
import type { RecordRow } from '../../lib/types';
import { Dial } from '../../platform/Dial';
import { RecordForm } from '../../platform/RecordForm';
import { Drop } from '../../ui/Drop';
import { BackSign, PersonSlot } from '../../ui/Frame';
import { Icon, type IconName } from '../../ui/Icon';
import { Back, TitleMark } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { useChart } from '../clinical/api';
import { SosBell } from '../../shell/SosBell';
import { flagWords } from '../clinical/shared';
import { useOpenCrisis } from '../crisis/CrisisMark';
import { PlaceHelp } from '../help/PlaceHelp';
import type { RecordTop } from '../registry';
import { AddMenu } from './AddMenu';
import { useCase } from './case';
import { BookHere, visitDraft } from '../calendar/BookHere';
import { WriteHere } from '../messaging/WriteHere';
import { MemberPhoto, StickyDialog } from './ChartNotes';
import { ContactDialog } from './ContactDialog';
import { NameLine } from './NameLine';
import { ageWords, formatClockTime, harms, holdWays, KeptMember, reachRules, recorded, saidName, TALK, yearsOld } from './Head';
import { useMoneyFacts } from './money-facts';

const ChartSearchDrawer = later(() => import('./ChartSearchPage'), 'ChartSearchDrawer', true);

/** What the chart says of the person; nothing where this role opens no part of it. */
export const useMemberChart = (member: RecordRow) => { const { can } = useMeta(); return useChart(can('diagnosis.view') || can('allergy.view') || can('medication.view') ? String(member.id) : undefined).data; };
/** The language a person speaks when it is not English, and whether an interpreter is needed: "Spanish, interpreter needed". */
export function useSpeaks(member: RecordRow): string | null {
  const { option } = useMeta(); const language = member.spoken_language ? option('language', member.spoken_language)?.label ?? String(member.spoken_language) : null;
  return language || member.interpreter_needed ? [language, member.interpreter_needed ? 'interpreter needed' : null].filter(Boolean).join(', ') : null;
}
/** Only the first word of the line is capitalized; a name in capital letters stays as it is. */
const inOneLine = (words: string): string => words.replace(/, ([A-Z])(?=[a-z])/g, (_, c: string) => `, ${c.toLowerCase()}`);
export const allergyLine = (chart: ReturnType<typeof useMemberChart>, show = 3): string | null => (chart ? (chart.allergies.list.length ? inOneLine(allergyWords(chart.allergies.list, show)) : chart.allergies.noKnownAllergies ? 'None known' : 'Not asked yet') : null);
export const medicineLine = (chart: ReturnType<typeof useMemberChart>): string | null => (chart ? (chart.medications.active.length ? String(chart.medications.active.length) : chart.medications.none ? 'Takes none' : 'Not asked yet') : null);

/** What else must not be missed, the heaviest first. The allergies have a line of their own, a safety hold and alert notes a bar over the page. While the bar of a person in danger stands, this waits. */
function useWarnings(member: RecordRow): string[] {
  const { option } = useMeta(); const chart = useMemberChart(member); const danger = Boolean(useOpenCrisis(String(member.id)).data?.crisis); if (danger) return [];
  const label = (f: string) => option('safety_flag', f)?.label ?? flagWords(f); const safety = (member.safety_flags as string[] | null | undefined) ?? [];
  return [
    ...safety.filter((f) => !TALK.includes(f)).map(label), ...(chart?.flags ?? []).filter(harms).map((f) => f.label ?? flagWords(f.flag ?? f.key ?? '')),
    member.confidential_address === true ? 'Confidential address' : null,
  ].filter((x): x is string => Boolean(x)).filter((x, i, all) => all.indexOf(x) === i);
}

/** Somebody inactive, closed or gone says so beside the name; how an open case stands is on the overview. */
function useStanding(member: RecordRow): string | null {
  const { option } = useMeta(); const ep = useCase(member.id).data?.episode;
  if (member.status === 'inactive') { const why = member.inactive_reason ? option('member_inactive_reason', String(member.inactive_reason))?.label : null; return `Inactive${member.inactive_on ? ` since ${formatDate(member.inactive_on)}` : ''}${why ? `: ${why}` : ''}`; }
  if (member.status === 'deceased') return 'Died'; return ep?.stage === 'closed' ? 'Case closed' : null;
}

const Sign = ({ icon, off }: { icon: IconName; off?: boolean }) => <span className={off ? 'mt-sign is-off' : 'mt-sign'}><Icon name={icon} size={20} /></span>;
/** The phone calls and the bubble writes. Where one of them may do harm its sign is struck through and says why; what to know before a call stands beside the number, once. */
function Reach({ member, name, onWrite, words }: { member: RecordRow; name: string; onWrite: () => void; /** On the card of a computer the two say what they do. */ words?: boolean }) {
  const { option, can } = useMeta(); const id = String(member.id); const phone = useSize() === 'phone'; const crisis = useOpenCrisis(id).data?.crisis; const { dial, safe } = dialOf(member); const speaks = useSpeaks(member);
  const notes = phoneNotes(member, 'phone'); const never = !safe && notes.includes('Do not call'); const hidden = Boolean(member._masked?.includes('phone')); const tel = dial ? `tel:${dial.replace(/[^\d+]/g, '')}` : undefined;
  const best = [member.preferred_contact ? `by ${option('contact_method', member.preferred_contact)?.label.toLowerCase()}` : null, member.best_time ? String(member.best_time) : null].filter(Boolean).join(', ');
  const know = [speaks && speaks !== 'English' ? speaks : null, best && `Best reached ${best}`, safe ? 'This is the safe number' : null, member.ok_voicemail === false ? 'Leave no voicemail' : null].filter((x): x is string => Boolean(x));
  const callSign = <Button shape={words ? undefined : 'circle'} icon={<Sign icon="phone" off={never || !dial} />} aria-label={!dial ? 'Call: no phone number' : never ? 'Call: asked not to be called' : `Call ${name}`} title={dial && !never ? `Call ${formatPhone(dial)}` : undefined}>{words ? 'Call' : undefined}</Button>;
  const fix = can('member.edit') && <Link to={`${memberAddress(id)}?edit=1&field=phone`}>{dial ? 'Change' : 'Add a phone number'}</Link>;
  const call = hidden || crisis ? null
    : !dial ? <Drop end title="No phone number" done="Close" content={<div className="mt-know"><p>Nobody has written down a number for {name}.</p>{fix}</div>}>{callSign}</Drop>
      : never ? <Drop end title={`${name} asked not to be called`} done="Close" content={<div className="mt-know"><p>{formatPhone(dial)}</p>{fix}</div>}>{callSign}</Drop>
        : phone && !know.length ? <Button shape={words ? undefined : 'circle'} href={tel} data-dial={id} icon={<Sign icon="phone" />} aria-label={`Call ${name}`}>{words ? 'Call' : undefined}</Button>
          : <Drop end title={`Call ${name}`} done="Close" content={<div className="mt-know">{know.length > 0 && <ul>{know.map((k) => <li key={k}>{k}</li>)}</ul>}<Button type="primary" href={tel} data-dial={id} icon={<Icon name="phone" />}>{formatPhone(dial)}</Button><small>After the call, write it down in Notes and contacts.</small></div>}>{callSign}</Drop>;
  const noText = member.unsafe_to_text === true ? 'A text can put this person in danger' : member.ok_text === false ? `${name} asked for no texts` : null;
  const quiet = typeof member.quiet_start === 'string' && typeof member.quiet_end === 'string' ? `No messages from ${formatClockTime(member.quiet_start)} to ${formatClockTime(member.quiet_end)}.` : null;
  const write = !can('conversation.view') ? null : noText
    ? <Drop end title={noText} done="Close" content={<div className="mt-know">{quiet && <p>{quiet}</p>}<Link to={memberAddress(id, 'notes')}>Open the messages so far</Link></div>}><Button shape={words ? undefined : 'circle'} icon={<Sign icon="chat" off />} aria-label={`Message: ${noText}`}>{words ? 'Message' : undefined}</Button></Drop>
    : <Button shape={words ? undefined : 'circle'} icon={<Sign icon="chat" />} aria-label={`Write to ${name}`} title={`Write to ${name}`} onClick={onWrite}>{words ? 'Message' : undefined}</Button>;
  return <>{call}{write}</>;
}

/** Everything about the person that does not have to be seen all the time, and what is done with the record as a whole. */
function WhoSheet({ member, at, name, onClose, add }: { member: RecordRow; at: RecordTop; name: string; onClose: () => void; /** On a computer everything that can be added stands here; a phone has it beside the title. */ add?: ReactNode }) {
  const { option, can, personName } = useMeta(); const id = String(member.id); const [, setAsked] = useSearchParams(); const chart = useMemberChart(member); const speaks = useSpeaks(member); const ep = useCase(member.id).data?.episode; const money = useMoneyFacts(member);
  const star = useContext(TitleMark); const [more, setMore] = useState(false); const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null); const program = useRecord('episode', ep && can('episode.view') ? ep.id : undefined).data?._labels?.program_id;
  const safety = (member.safety_flags as string[] | null | undefined) ?? []; const rules = reachRules(member); const harm: Array<[string, ReactNode]> = [
    ...(member.safety_hold ? [['Safety hold', [holdWays(member), recorded(chart?.warnings?.hold)].filter(Boolean).join('. ')] as [string, ReactNode]] : []),
    ...safety.filter((f) => !TALK.includes(f)).map((f): [string, ReactNode] => [label('safety_flag', f) ?? flagWords(f), recorded(chart?.warnings?.[f])]),
    ...(chart?.flags ?? []).filter(harms).map((f): [string, ReactNode] => [f.label ?? flagWords(f.flag ?? f.key ?? ''), f.message ?? f.form_name]),
  ];
  const manager = ep?.care_manager_id ?? (member.care_manager_id ? String(member.care_manager_id) : null); const reads = member.written_language && member.written_language !== (member.spoken_language ?? 'english') ? label('language', member.written_language) : null;
  const talk = safety.filter((f) => TALK.includes(f) && !(member.interpreter_needed && f === 'interpreter_needed')).map((f) => label('safety_flag', f) ?? flagWords(f));
  const facts: Array<[string, ReactNode, string?]> = ([
    ['Phone', !dialOf(member).dial && !member._masked?.includes('phone') ? 'Not on file' : <Dial of={member} id={id} />], ['Language', [speaks, reads && `reads ${reads}`].filter(Boolean).join(', ') || 'Not asked yet'],
    ['Best reached', [member.preferred_contact ? `By ${label('contact_method', member.preferred_contact)?.toLowerCase()}` : null, member.best_time ? String(member.best_time) : null].filter(Boolean).join(', ')], ['Good to know', [...talk, rules].filter(Boolean).join('. ')],
    ['Allergies', chart && (chart.allergies.list.length ? chart.allergies.list.map((a) => [allergyName(a), a.reaction ? String(a.reaction).toLowerCase() : null].filter(Boolean).join(', ')).join('; ') : allergyLine(chart)), chart?.allergies.list.length ? 'is-late' : undefined], ['Medicines', medicineLine(chart)],
    ...(harm.length ? [['Safety', <ul key="harm">{harm.map(([what, why]) => <li key={what}><b>{what}</b>{why && <small>{why}</small>}</li>)}</ul>, 'is-late']] : []),
    ['Program', ep ? [program ? String(program) : null, label('episode_stage', ep.stage)?.toLowerCase()].filter(Boolean).join(', ') : member.status ? label('member_status', member.status) : null], ['Care manager', manager ? personName(manager) : 'Nobody yet'],
    ...money.map(([k, v]) => [k, v]), ['Sex, pronouns', [label('sex_at_birth', member.sex_at_birth), label('pronouns', member.pronouns)].filter(Boolean).join(', ')], ['Member no.', member.number ? String(member.number) : null],
  ] as Array<[string, ReactNode, string?]>).filter(([, v]) => Boolean(v));
  const act = (icon: IconName, words: string, run: () => void) => <button type="button" className="mt-act" onClick={() => { onClose(); run(); }}><Icon name={icon} size={20} />{words}</button>;
  const link = (icon: IconName, words: string, to: string) => <Link className="mt-act" to={to} onClick={onClose}><Icon name={icon} size={20} />{words}</Link>;
  return (
    <div className="mt-sheet">
      <dl>{facts.map(([k, v, look]) => <div key={k}><dt>{k}</dt><dd className={look}>{v}</dd></div>)}</dl>
      <div className="mt-acts">
        {add}
        {link('person', 'All details', memberAddress(id, 'person'))}
        {act('search', 'Search the record', () => setAsked((was) => { const next = new URLSearchParams(was); next.set('find', '1'); return next; }, { replace: true }))}
        {star && <div className="mt-act">{star(String(member._name ?? name))}Favorite</div>}
        {ep && ['enrolled', 'outreach'].includes(ep.stage) && can('episode.edit') && link('flag', 'Close case', `/closing/${ep.id}`)}
        {ep && ['closing', 'closed'].includes(ep.stage) && link('flag', ep.stage === 'closing' ? 'Continue closing' : 'Closing summary', `/closing/${ep.id}`)}
        <PlaceHelp object="member" place="overview" row />
        {(at.menu.length > 0 || at.extra) && <button type="button" className="mt-act" aria-expanded={more} onClick={() => setMore(!more)}><Icon name="more" size={20} />Edit, print and more<Icon name={more ? 'up' : 'down'} size={12} /></button>}
        {more && <div className="mt-more pg-more">{at.extra}<Menu items={at.menu} selectable={false} onClick={onClose} /></div>}
      </div>
    </div>
  );
}

export function MemberTop({ member, at, paper }: { member: RecordRow; at: RecordTop; /** A page that is written on keeps its own line: the bar of the app stays away there. */ paper?: boolean }) {
  const bar = useContext(PersonSlot);
  const { can } = useMeta(); const client = useQueryClient(); const phone = useSize() === 'phone'; const { pathname } = useLocation(); const id = String(member.id); const ep = useCase(member.id).data?.episode;
  const name = saidName(member) ?? String(member._name ?? 'Member'); const first = String(member.preferred_name || member.first_name || name); const born = member.date_of_birth ? String(member.date_of_birth) : null; const age = born ? yearsOld(born, agencyToday()) : null;
  const years = born && age !== null ? (age >= 6 ? String(age) : ageWords(born, agencyToday(), age)) : null; const warnings = useWarnings(member); const standing = useStanding(member); const who = at.sheet === 'who'; const line = born ? `${years}, born ${formatDate(born)}` : 'No date of birth';
  useEffect(() => { named(pathname, name); }, [pathname, name]);
  // Links and tasks open the log with ?contact=1 and the search with ?find=<words>, also while the member already stands open.
  const [asked, setAsked] = useSearchParams(); const drop = (key: string) => setAsked((was) => { const next = new URLSearchParams(was); next.delete(key); return next; }, { replace: true });
  const [own, setOwn] = useState<null | 'contact' | 'task' | 'sticky' | 'stay' | 'message' | 'visit' | 'allergy' | 'vitals' | 'medicine'>(null); const adding = asked.get('add'); const open = own ?? (asked.get('contact') === '1' || adding === 'contact' ? 'contact' : adding === 'task' && asked.get('tab') !== 'tasks' ? 'task' : null); const find = asked.get('find');
  const close = () => { setOwn(null); for (const k of ['contact', 'add']) if (asked.has(k)) drop(k); }; const done = () => { close(); void client.invalidateQueries({ queryKey: ['case', member.id] }); }; const base = { member_id: member.id, ...(ep ? { episode_id: ep.id } : {}) };
  const chart = useMemberChart(member); const allergies = allergyLine(chart, 3);
  const allergy = allergies && <button type="button" className={chart!.allergies.list.length ? 'mc-allergy is-bad' : allergies === 'Not asked yet' ? 'mc-allergy is-warn' : 'mc-allergy'} onClick={() => at.onSheet('who')}>
    {chart!.allergies.list.length > 0 ? <Icon name="warning" /> : allergies === 'Not asked yet' && <Icon name="error" on />}{chart!.allergies.list.length ? allergies : allergies === 'Not asked yet' ? 'Allergies not asked yet' : 'No known allergies'}</button>;
  const sheet = <WhoSheet member={member} at={at} name={name} onClose={() => at.onSheet(null)} add={phone ? undefined : <AddMenu member={member} name={first} on={(what) => { at.onSheet(null); setOwn(what); }}><button type="button" className="mt-act"><Icon name="plus" size={20} />Add</button></AddMenu>} />;
  // In the bar all allergies stand, so that every one can be read when the line is opened.
  const all = allergyLine(chart, Number.MAX_SAFE_INTEGER);
  const under = (tap: () => void) => all && <button type="button" className={chart!.allergies.list.length ? 'mc-allergy is-bad' : all === 'Not asked yet' ? 'mc-allergy is-warn' : 'mc-allergy'} onClick={tap}>
    {chart!.allergies.list.length > 0 ? <Icon name="warning" /> : all === 'Not asked yet' && <Icon name="error" on />}{chart!.allergies.list.length ? all : all === 'Not asked yet' ? 'Allergies not asked yet' : 'No known allergies'}</button>;
  const says = (standing || warnings.length > 0) && <div className="mc-says">{standing && <span>{standing}</span>}{warnings.length > 0 && <button type="button" className="mc-allergy is-bad" onClick={() => at.onSheet('who')}><Icon name="warning" />{warnings.slice(0, 2).join('. ')}{warnings.length > 2 ? ` and ${count(warnings.length - 2, 'more warning', 'more warnings')}` : ''}</button>}</div>;
  const add = <AddMenu member={member} name={first} on={setOwn}><Button className="mc-add" icon={<Icon name="plus" size={16} />} aria-label={`Add for ${first}`}>Add</Button></AddMenu>;
  return (
    <>
      {phone && !paper ? (
        <>
          {bar.line && createPortal(
            <div className="mc-bar is-top">
              <span className="mc-back"><BackSign to={at.back.to} label={at.back.label} /></span>
              <button type="button" className="mn-face" aria-haspopup="dialog" aria-expanded={who} aria-label={`Show who ${first} is`} onClick={() => at.onSheet('who')}><MemberPhoto member={member} canEdit={false} /></button>
              <NameLine name={<>{name}{years && <span>,{'\u00a0'}{years}</span>}</>} label={`${name}, ${line}`} expanded={who} onWho={() => at.onSheet('who')} under={under} />
            </div>, bar.line)}
          {bar.reach && createPortal(<Reach member={member} name={first} onWrite={() => setOwn('message')} />, bar.reach)}
          {says}
          {at.first && at.slot && createPortal(add, at.slot)}
        </>
      ) : phone ? (
        <>
          <header className="mc-bar">
            <span className="mc-back"><BackSign to={at.back.to} label={at.back.label} /></span>
            <button type="button" className="mn-face" aria-haspopup="dialog" aria-expanded={who} aria-label={`Show who ${first} is`} onClick={() => at.onSheet('who')}><MemberPhoto member={member} canEdit={false} /></button>
            <NameLine name={<>{name}{years && <span>,{'\u00a0'}{years}</span>}</>} label={`${name}, ${line}`} expanded={who} onWho={() => at.onSheet('who')} under={under} />
            <div className="mc-do"><SosBell /><Reach member={member} name={first} onWrite={() => setOwn('message')} /></div>
          </header>
          {says}
          {at.first && at.slot && createPortal(add, at.slot)}
        </>
      ) : (
        <header className="mc">
          <Back {...at.back} /><KeptMember member={member} />
          <div className="mc-who">
            <MemberPhoto member={member} canEdit={can('member.edit')} />
            <div className="mc-name">
              <h1><Popover trigger="click" placement="bottomLeft" open={who} onOpenChange={(on) => at.onSheet(on ? 'who' : null)} content={sheet}><button type="button" aria-haspopup="dialog" aria-expanded={who} aria-label={`${name}, ${line}. Show who this is`}>{name}</button></Popover></h1>
              <p>{line}</p>
            </div>
          </div>
          {allergy}
          {says}
          <div className="mc-do"><Reach member={member} name={first} onWrite={() => setOwn('message')} words /></div>
        </header>
      )}
      {phone && <Drawer placement="bottom" size="large" className="mt-drawer" title={<>{name}<small>{line}</small></>} open={who} onClose={() => at.onSheet(null)}>{sheet}</Drawer>}
      {find !== null && <ChartSearchDrawer id={member.id} first={find === '1' ? '' : find} onClose={() => drop('find')} />}
      {open === 'contact' && <ContactDialog memberId={member.id} onClose={(logged) => (logged ? done() : close())} />}
      {open === 'task' && <RecordForm object="task" open defaults={{ ...base, status: 'open' }} title="New task" onClose={close} onSaved={done} />}
      {open === 'stay' && <RecordForm object="transition_event" open defaults={{ member_id: member.id }} title="Record a hospital stay" onClose={close} onSaved={done} />}
      {open === 'sticky' && <StickyDialog memberId={id} onClose={close} />}
      {open === 'allergy' && <RecordForm object="allergy" open title="Add allergy" defaults={{ member_id: member.id, status: 'active' }} onClose={close} onSaved={done} />}
      {open === 'vitals' && <RecordForm object="vital_sign" open title="Add vital signs" defaults={{ member_id: member.id, taken_at: new Date().toISOString() }} onClose={close} onSaved={done} />}
      {open === 'medicine' && <RecordForm object="medication" open title="Add medicine" defaults={{ member_id: member.id, status: 'active' }} onClose={close} onSaved={done} />}
      {open === 'visit' && <BookHere draft={visitDraft(member, ep?.id)} onDone={close} />}
      {open === 'message' && <WriteHere member={member} name={name} onClose={close} />}
    </>
  );
}
