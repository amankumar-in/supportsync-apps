// One page about a member for paper: who they are, how to reach them, who is responsible, coverage, care team, and the
// health facts that must not be missed. Precedent: the face sheet of hospital and behavioral health records.
import { phoneNotes } from '../../lib/phone-note';
import { act } from '../cards/data';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatPhone } from '../../lib/format';
import { memberWay } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useWayBack } from '../../lib/way-back';
import { Back } from '../../ui/Page';
import type { RecordRow } from '../../lib/types';
import { useChart } from '../clinical/api';
import { LoadError, PrintPage } from '../clinical/shared';
import { MemberPhoto } from './ChartNotes';
import { useChartPrint } from './print';
import { allergyName } from '../../lib/allergy-words';

const useRows = (object: string, id: string | undefined, allowed: boolean) => useQuery({ queryKey: ['face-sheet', object, id], enabled: Boolean(id) && allowed,
  queryFn: () => api<{ records: RecordRow[] }>(`/api/o/${object}/query`, { json: { filters: [{ field: 'member_id', op: 'eq', value: id }], pageSize: 50 } }).then((r) => r.records) });

interface PrintContact { address: string | null; address_why: string | null; phone: string | null; phone_alt: string | null; phone_why: string | null }

export function FaceSheetPage() {
  const { id } = useParams();
  const { can, option, personName } = useMeta();
  const member = useQuery({ queryKey: ['record', 'member', id, 'face-sheet'], queryFn: () => api<RecordRow>(`/api/o/member/${id}`) });
  const chart = useChart(id);
  const coverage = useRows('coverage', id, can('coverage.view')); const contacts = useRows('member_contact', id, can('member_contact.view')); const episodes = useRows('episode', id, can('episode.view')); const team = useRows('care_team_member', id, can('care_team_member.view'));
  const reach = useQuery({ queryKey: ['record', 'member', id, 'print-contact'], queryFn: () => act<PrintContact>('get_print_contact', { member_id: id }) });
  useChartPrint('member', id, 'face_sheet'); const back = useWayBack(memberWay(String(id), member.data?._name as string | undefined));
  if (member.error) return <LoadError page error={member.error} onRetry={() => void member.refetch()} />;
  if (reach.error) return <LoadError page error={reach.error} onRetry={() => void reach.refetch()} />;
  if (!member.data || !reach.data) return <div className="ss-page" aria-busy="true" />;
  const m = member.data; const c = chart.data;
  const word = (list: string, v: unknown) => (Array.isArray(v) ? v.map((x) => option(list, x)?.label ?? x).join(', ') : v ? option(list, v)?.label ?? String(v) : '');
  const to = reach.data; const address = to.address ?? (to.address_why || (m.no_fixed_address ? 'No fixed address' : ''));
  const phone = (v: unknown) => (v ? formatPhone(String(v)) : '');
  const own = (key: 'phone' | 'phone_alt') => { const v = to[key]; return v ? [formatPhone(v), ...phoneNotes(m, key)].join(', ') : ''; };
  const facts = (rows: Array<[string, ReactNode]>) => <dl className="fs-facts">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
  const table = (head: string[], rows: ReactNode[][], none: string) => (rows.length ? <table className="fs-table"><thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table> : <p>{none}</p>);
  const section = (title: string, body: ReactNode) => <section className="cl-print-section"><h4>{title}</h4>{body}</section>;
  const day = (v: unknown) => (v ? formatDate(v) : '');
  const live = (contacts.data ?? []).filter((x) => !x.revoked_on);
  return (
    <><Back {...back} /><PrintPage title="Face sheet" sub={<><span>{String(m._name ?? '')}</span><span>{String(m.number)}</span></>}>
      <div className="fs-top">
        {Boolean(m.photo_id) && <MemberPhoto member={m} size={96} />}
        {facts([['Name', [m.first_name, m.middle_name, m.last_name, m.suffix].filter(Boolean).join(' ')], ['Preferred name', m.preferred_name as string], ['Date of birth', `${day(m.date_of_birth)}${c?.member.age != null ? ` (${c.member.age} years)` : ''}`], ['Sex assigned at birth', word('sex_at_birth', m.sex_at_birth)], ['Gender identity', word('gender', m.gender_identity)], ['Pronouns', word('pronouns', m.pronouns)], ['Medi-Cal ID (CIN)', m.cin as string], ['Status', word('member_status', m.status)]])}
      </div>
      {section('Contact', facts([['Phone', own('phone') || (to.phone_why ?? '')], ['Alternate phone', own('phone_alt')], ['Email', m.email as string], ['Address', address], ['Spoken language', word('language', m.spoken_language)], ['Written language', word('language', m.written_language)], ['Interpreter', m.interpreter_needed ? 'Needed' : ''], ['Best time to contact', m.best_time as string]]))}
      {(m.safety_hold || (m.safety_flags as string[] | null)?.length) ? section('Safety', <p>{[m.safety_hold ? 'Safety hold' : '', word('safety_flag', m.safety_flags)].filter(Boolean).join(', ')}</p>) : null}
      {section('Family and helpers', table(['Name', 'Relationship', 'Phone', 'Role'], live.map((x) => [`${x.first_name} ${x.last_name}`, word('relationship', x.relationship), phone(x.phone), [x.is_emergency && 'Emergency contact', x.is_guardian && 'Legal guardian', x.is_guarantor && 'Guarantor', x.may_discuss && 'May discuss care'].filter(Boolean).join(', ')]), 'None recorded'))}
      {section('Coverage', table(['Plan', 'Member ID', 'Start', 'End'], (coverage.data ?? []).filter((x) => x.status === 'active').map((x) => [x._labels?.payer_id ?? String(x.plan_name ?? ''), String(x.member_number_text ?? ''), day(x.effective_date ?? x.start_date), day(x.end_date)]), 'None recorded'))}
      {section('Programs', table(['Program', 'Stage', 'Enrolled', 'Lead care manager'], (episodes.data ?? []).filter((x) => x.stage !== 'closed').map((x) => [x._labels?.program_id ?? '', word('episode_stage', x.stage), day(x.enrolled_on), x.care_manager_id ? personName(x.care_manager_id) : '']), 'No open program'))}
      {section('Care team', table(['Name', 'Role', 'Organization', 'Phone'], [...(m.pcp_name ? [[String(m.pcp_name), 'Primary care provider', m._labels?.pcp_organization_id ?? '', '']] : []), ...(team.data ?? []).filter((x) => x.active !== false).map((x) => [String(x.name), word('care_team_role', x.role), String(x.organization_name ?? ''), phone(x.phone)])], 'None recorded'))}
      {c && section('Allergies', <p>{c.allergies.list.length ? c.allergies.list.map((a) => `${allergyName(a)}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ') : c.allergies.noKnownAllergies ? 'No known allergies' : 'Not recorded'}</p>)}
      {c && section('Diagnoses', table(['Code', 'Diagnosis'], c.problems.active.map((d) => [String(d.code ?? ''), String(d.description ?? '')]), 'None recorded'))}
      {c && section('Medications', table(['Medication', 'Dose', 'Frequency', 'Prescriber'], c.medications.active.map((x) => [String(x.name), String(x.dose ?? ''), String(x.frequency ?? ''), String(x.prescriber ?? '')]), 'None recorded'))}
    </PrintPage></>
  );
}
