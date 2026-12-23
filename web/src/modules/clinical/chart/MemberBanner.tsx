// The strip across the top of a member's chart: who they are at a glance, and what must not be missed
// (allergies, safety flags, an interpreter, alerts from screenings, a recent hospital stay).
import { AddStickyNote, MemberPhoto, StickyNotes } from '../../members/ChartNotes';
import { MemberTodos } from '../../tasks/MemberTodos';
import { AlertOutlined, MedicineBoxOutlined, SafetyOutlined, TranslationOutlined, WarningOutlined } from '@ant-design/icons';
import { formatDate } from '../../../lib/format';
import { Space, Tag, Tooltip, Typography } from 'antd';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { useChart } from '../api';

/** A flag a form sets is a short code such as fall_risk. */
const words = (code: string) => { const t = code.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

export function MemberBanner({ member }: { member: RecordRow }) {
  const { option, can, personName } = useMeta();
  const allowed = can('diagnosis.view') || can('allergy.view') || can('medication.view');
  const chart = useChart(allowed ? String(member.id) : undefined);
  const m = member as Record<string, unknown>;
  const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null);
  const age = chart.data?.member.age ?? null;
  const allergies = chart.data?.allergies;
  const recentStay = chart.data?.transitions.find((t) => !t.follow_up_done_on && t.discharge_date);
  const safety = (m.safety_flags as string[] | null | undefined) ?? [];
  const facts = [
    m.date_of_birth ? `${age !== null ? `${age} ${age === 1 ? 'year' : 'years'}` : ''}` : null,
    label('sex_at_birth', m.sex_at_birth),
    label('pronouns', m.pronouns),
    m.cin ? `CIN ${String(m.cin)}` : null,
    m.mrn ? `MRN ${String(m.mrn)}` : null,
    m.care_manager_id ? `Care manager: ${personName(m.care_manager_id)}` : null,
  ].filter(Boolean);
  return (
    <div className="cl-banner" role="region" aria-label="Member summary">
      <MemberPhoto member={member} canEdit={can('member.edit')} />
      <Typography.Text className="cl-banner-facts">{facts.join(' · ')}</Typography.Text>
      <Space size={[6, 6]} wrap className="cl-banner-tags">
        <MemberTodos memberId={String(member.id)} memberName={String(m.first_name ?? member._name ?? 'this member')} />
        <AddStickyNote memberId={String(member.id)} />
        {Boolean(m.safety_hold) && <Tooltip title={String(m.safety_notes ?? 'No messages are sent to this member.')}><Tag color="red" icon={<SafetyOutlined />}>Safety hold</Tag></Tooltip>}
        {safety.map((f) => <Tag key={f} color="volcano" icon={<WarningOutlined />}>{label('safety_flag', f) ?? f}</Tag>)}
        {Boolean(m.interpreter_needed) && <Tag color="purple" icon={<TranslationOutlined />}>Interpreter{m.spoken_language ? `: ${label('language', m.spoken_language) ?? m.spoken_language}` : ''}</Tag>}
        {allergies && (allergies.list.length > 0
          ? <Tooltip title={allergies.list.map((a) => `${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ')}><Tag color="red" icon={<MedicineBoxOutlined />}>Allergies: {allergies.list.slice(0, 3).map((a) => String(a.allergen)).join(', ')}{allergies.list.length > 3 ? ` +${allergies.list.length - 3}` : ''}</Tag></Tooltip>
          : allergies.noKnownAllergies ? <Tag color="green">No known allergies</Tag> : <Tag>Allergies not recorded</Tag>)}
        {(chart.data?.flags ?? []).slice(0, 3).map((f, i) => <Tooltip key={i} title={f.message ?? f.form_name}><Tag color={f.severity === 'critical' ? 'red' : 'orange'} icon={<AlertOutlined />}>{f.label ?? words(f.flag ?? f.key ?? '')}</Tag></Tooltip>)}
        {recentStay && <Tag color="gold">Hospital follow-up due{recentStay.follow_up_due ? ` ${formatDate(recentStay.follow_up_due)}` : ''}</Tag>}
        {chart.data?.problems.primary && <Tag>{String(chart.data.problems.primary.code ?? '')} {String(chart.data.problems.primary.description ?? '')}</Tag>}
      </Space>
      <StickyNotes memberId={String(member.id)} />
    </div>
  );
}
