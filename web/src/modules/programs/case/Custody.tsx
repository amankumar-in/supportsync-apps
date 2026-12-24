// Time in custody and the release: where the member is, when the release is expected, and the meetings that follow it. Precedent: reentry planning in justice case management systems, where
// each booking is its own record and the dates after release count from the release itself.
import { Button, Form, Input } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useSaveRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DateInput, FieldInput, LookupInput, UserInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { MoreActions, Facts, Section, Status } from '../../../ui/Page';
import { Ask } from '../Ask';
import { FormPanel, need, type Values } from '../FormPanel';
import { day, type CaseWorkView, type Facility } from './data';

const KNOWN = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unknown', label: 'Not known' }];
const FIELDS = ['facility_id', 'facility_name', 'facility_type', 'booked_on', 'expected_release_on', 'notice_received_on', 'handoff_on', 'release_county', 'release_plan', 'prerelease_coverage', 'prerelease_services', 'community_ecm_eligible', 'plan_instruction', 'source', 'owner_user_id', 'backup_user_id', 'notes'] as const;

export function StayPanel({ stay, d, onClose }: { stay: RecordRow | null; d: CaseWorkView; onClose: () => void }) {
  const save = useSaveRecord('custody_stay'); const { can, meta } = useMeta(); const released = Boolean(stay?.released_on);
  const run = (v: Values) => save.mutateAsync({ id: stay?.id, values: { ...(stay ? {} : { member_id: d.episode.member_id, episode_id: d.episode.id }), ...Object.fromEntries(FIELDS.filter((k) => k in v).map((k) => [k, v[k] ?? null])) } });
  return (
    <FormPanel title={stay ? 'Edit custody stay' : 'Record custody'} ok={stay ? 'Save custody stay' : 'Record custody'} done={stay ? 'Custody stay saved' : 'Custody recorded'} readOnly={Boolean(stay) && !can('custody_stay.edit')} onClose={onClose} run={run}
      initial={stay ? Object.fromEntries(FIELDS.map((k) => [k, stay[k] ?? undefined])) : { prerelease_coverage: 'unknown', prerelease_services: 'unknown', community_ecm_eligible: 'unknown', owner_user_id: d.episode.care_manager_id ?? meta.user.id }}>
      <StayFields stay={stay} released={released} />
    </FormPanel>
  );
}
function StayFields({ stay, released }: { stay: RecordRow | null; released: boolean }) {
  const form = Form.useFormInstance(); const { field } = useMeta(); const f = (k: string) => <FieldInput field={field('custody_stay', k)!} />; const facility = Form.useWatch('facility_id', form); const type = Form.useWatch('facility_type', form);
  return (
    <>
      <Form.Item name="facility_id" label="Facility in the state’s list"><LookupInput object="facility_readiness" initialLabel={stay?._labels?.facility_id ?? undefined} onPick={(name) => { if (name) form.setFieldValue('facility_name', name); }} /></Form.Item>
      <Form.Item name="facility_name" label="Facility name" rules={facility ? [] : need('Facility name')}><Input maxLength={160} /></Form.Item>
      <Form.Item name="facility_type" label="Facility type" rules={need('Facility type')}>{f('facility_type')}</Form.Item>
      <div className="pr-pair"><Form.Item name="booked_on" label="Entry date">{f('booked_on')}</Form.Item><Form.Item name="expected_release_on" label="Expected release date">{f('expected_release_on')}</Form.Item></div>
      <Form.Item name="source" label="Information source" rules={need('Information source')}><Input maxLength={200} placeholder="Name and role, or the notice" /></Form.Item>
      <Form.Item name="prerelease_coverage" label="Has pre-release Medi-Cal"><Choose options={KNOWN} /></Form.Item>
      <Form.Item name="prerelease_services" label="Received pre-release services" extra="The meetings after release are planned only when the answer is yes."><Choose options={KNOWN} /></Form.Item>
      <Form.Item name="community_ecm_eligible" label="Eligible for community ECM"><Choose options={KNOWN} /></Form.Item>
      <div className="pr-pair"><Form.Item name="notice_received_on" label="Release notice received">{f('notice_received_on')}</Form.Item><Form.Item name="handoff_on" label="Warm handoff done">{f('handoff_on')}</Form.Item></div>
      <Form.Item name="release_county" label="County after release" extra={released ? undefined : 'Where the member will live, as they or the facility say.'}>{f('release_county')}</Form.Item>
      <Form.Item name="release_plan" label="Release plan"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item>
      {['jail', 'prison'].includes(type) && <Form.Item name="plan_instruction" label="Plan’s instruction for the referral" extra="For a youth or former foster youth. The plan’s form may name youth facilities only.">{f('plan_instruction')}</Form.Item>}
      <div className="pr-pair"><Form.Item name="owner_user_id" label="Owner"><UserInput /></Form.Item><Form.Item name="backup_user_id" label="Backup"><UserInput /></Form.Item></div>
      <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
    </>
  );
}

function ReleaseDialog({ stay, today, onClose }: { stay: RecordRow; today: string; onClose: () => void }) {
  const save = useSaveRecord('custody_stay'); const { field } = useMeta(); const known = stay.prerelease_services && stay.prerelease_services !== 'unknown';
  return (
    <Ask title="Record release" ok="Record release" done="Release recorded" onClose={onClose} initial={{ released_on: day(stay.expected_release_on) && day(stay.expected_release_on)! <= today ? day(stay.expected_release_on) : undefined, prerelease_services: known ? stay.prerelease_services : undefined, release_county: stay.release_county ?? undefined }} run={(v) => save.mutateAsync({ id: stay.id, values: { released_on: v.released_on, prerelease_services: v.prerelease_services, release_county: v.release_county ?? null } })}>
      <Form.Item name="released_on" label="Release date" rules={need('Release date')}><DateInput disabledDate={(x) => x.format('YYYY-MM-DD') > today} /></Form.Item>
      <Form.Item name="prerelease_services" label="Received pre-release services" rules={need('Answer')} extra="If yes, the first and second meetings are planned from the release date."><Choose options={KNOWN} /></Form.Item>
      <Form.Item name="release_county" label="County after release"><FieldInput field={field('custody_stay', 'release_county')!} /></Form.Item>
    </Ask>
  );
}

/** Done, late or due, for a meeting or a handoff. */
function When({ due, done, today }: { due: unknown; done: unknown; today: string }) {
  if (done) return <>Done {formatDate(day(done))}</>; const on = day(due); if (!on) return null; return on < today ? <Status tone="bad">Late, due {formatDate(on)}</Status> : <>Due {formatDate(on)}</>;
}
function Published({ f }: { f: Facility }) {
  const { option } = useMeta();
  return <>{option('facility_ready', f.status)?.label ?? f.status}{f.status_date && `, ${formatDate(f.status_date)}`}<small className="pr-sub">{[f.source, f.retrieved_on && `read ${formatDate(f.retrieved_on)}`, f.target_on && f.status !== 'live' && `target ${formatDate(f.target_on)}`].filter(Boolean).join(', ')}</small></>;
}

export function Custody({ d }: { d: CaseWorkView }) {
  const { can, option, personName } = useMeta(); const [open, setOpen] = useState<null | 'edit' | 'release'>(null); const stays = d.stays ?? []; const s = stays.find((x) => x.status === 'in_custody') ?? stays[0]; if (!s) return null;
  const inside = s.status === 'in_custody'; const facility = d.facilities.find((f) => f.id === s.facility_id); const edit = can('custody_stay.edit'); const known = (v: unknown) => KNOWN.find((k) => k.value === v)?.label ?? 'Not known';
  return (
    <div id="custody" className="cs-anchor"><Section title="Custody and release" extra={edit && <span className="pr-row">{inside && <Button size="small" onClick={() => setOpen('release')}>Record release</Button>}<MoreActions label="Custody actions" items={[{ key: 'edit', label: 'Edit custody stay', onClick: () => setOpen('edit') }]} /></span>}>
      <Facts items={[
        ['Status', <Status key="s" tone={inside ? 'warn' : 'none'}>{option('custody_status', s.status)?.label ?? String(s.status)}</Status>],
        ['Facility', <>{String(s.facility_name ?? '')}<small className="pr-sub">{option('custody_facility_type', s.facility_type)?.label}</small></>],
        facility && ['State’s list', <Published key="p" f={facility} />],
        Boolean(s.booked_on) && ['Entry date', formatDate(day(s.booked_on))], inside && ['Expected release', s.expected_release_on ? formatDate(day(s.expected_release_on)) : 'Not known'], Boolean(s.released_on) && ['Released', formatDate(day(s.released_on))],
        (inside || Boolean(s.handoff_on)) && Boolean(s.handoff_due || s.handoff_on) && ['Warm handoff', <When key="h" due={s.handoff_due} done={s.handoff_on} today={d.today} />],
        ['Pre-release services', known(s.prerelease_services)],
        Boolean(s.first_meeting_due || s.first_meeting_on) && ['First meeting', <When key="1" due={s.recovery_due ?? s.first_meeting_due} done={s.first_meeting_on} today={d.today} />], Boolean(s.second_meeting_due || s.second_meeting_on) && ['Second meeting', <When key="2" due={s.second_meeting_due} done={s.second_meeting_on} today={d.today} />],
        Boolean(s.release_county) && ['County after release', option('county_ca', s.release_county)?.label ?? String(s.release_county)], Boolean(s.plan_instruction) && ['Plan’s instruction', String(s.plan_instruction)], Boolean(s.owner_user_id) && ['Owner', personName(s.owner_user_id as string)],
      ]} />
      {stays.length > 1 && <ul className="pr-past" aria-label="Earlier stays">{stays.filter((x) => x.id !== s.id).map((x) => <li key={x.id}><b>{String(x.facility_name ?? '')}</b><span>{[x.booked_on && formatDate(day(x.booked_on)), x.released_on && `released ${formatDate(day(x.released_on))}`].filter(Boolean).join(', ')}</span></li>)}</ul>}
      {open === 'edit' && <StayPanel stay={s} d={d} onClose={() => setOpen(null)} />}
      {open === 'release' && <ReleaseDialog stay={s} today={d.today} onClose={() => setOpen(null)} />}
    </Section></div>
  );
}
