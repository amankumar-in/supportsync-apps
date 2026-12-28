// A case without a care plan: the best way to begin for this member now, on the band, and the other ways under it. One press starts.
import { App, Button } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { useAiAway } from '../../ai/AiButton';
import { useAiButtons, useAiSettings } from '../../ai/WriteWithAi';
import { act } from '../../cards/data';
import { useCase } from '../../members/case';
import { NextBand } from '../../members/NextBand';
import { errorText, useClinicalSettings, useRefreshClinical } from '../api';
import { AskAdmin } from '../../../platform/denied';
import { Band, Rows, type RowItem } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { Panel } from '../../../ui/Page';
import type { AssessmentState } from './assessment-state';
import type { PlanVersion } from './data';

export function NoPlan({ episode, name, assessment, last }: { episode: RecordRow; name: string; assessment: AssessmentState; /** The newest plan of the case that is over. */ last?: PlanVersion }) {
  const { can } = useMeta(); const navigate = useNavigate(); const { message } = App.useApp(); const refresh = useRefreshClinical(); const ai = useAiButtons(); const away = useAiAway(); const aiOn = useAiSettings().data?.drafts.care_plan === true; const [busy, setBusy] = useState(false);
  const required = useClinicalSettings().data?.settings.carePlanRequiresAssessment !== false; const start = `/care-plans/start?episode=${episode.id}`; const mark = (icon: 'target' | 'assessment') => <Icon name={icon} size={24} />;
  const c = useCase(String(episode.member_id ?? '')).data; const toward = c?.episode?.id === episode.id ? c.toward : null;
  if (!can('care_plan.create')) return <Band calm mark={mark('target')} title="No care plan yet">The care manager of the case starts it. <AskAdmin /></Band>;
  const blank = async () => {
    setBusy(true);
    try { const r = await act<{ care_plan_id: string }>('start_care_plan', { episode_id: episode.id, assessment_id: assessment.usable[0]?.id ?? null, goals: [] }); refresh(); void message.success('Draft care plan created'); void navigate(`/care-plans/${r.care_plan_id}`); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  const { missing, signed, usable, planName } = assessment; const newest = usable[0];
  const others: Array<RowItem | false> = [
    Boolean(last) && { key: 'last', icon: 'copy', title: 'Last plan', note: `Copy version ${last!.version}${last!.approved_at ? `, approved ${formatDate(last!.approved_at)}` : ''}. Keep the goals that still fit`, to: `${start}&from=last&last=${last!.id}` },
    !signed && Boolean(missing) && { key: 'assessment', icon: 'assessment', tone: 'none', title: 'Signed assessment', note: required ? 'Not signed yet: this opens once it is' : 'Not signed yet' },
    { key: 'template', icon: 'list', title: 'Template', note: 'Goals that usually fit for a condition or a group of people', to: `${start}&from=template` },
    ai && aiOn && (away ? { key: 'ai', icon: 'ai', tone: 'none', title: 'AI draft from notes and transcripts', note: 'The AI cannot be reached now' } : { key: 'ai', icon: 'ai', title: 'AI draft from notes and transcripts', note: 'Each goal with the sentence it comes from', to: `${start}&from=ai` }),
    { key: 'blank', icon: 'file', title: 'Blank plan', note: 'Write the goals yourself', onClick: () => { if (!busy) void blank(); } },
  ];
  return (
    <div className="plc-stack">
      {signed ? <Band mark={mark('target')} title={`Start with what ${name} already told you`} actions={<Link to={`${start}&from=assessment`}><Button type="primary">Choose the goals</Button></Link>}>{planName ? `${planName}’s assessment form is final.` : `The assessment was signed ${formatDate(newest?.signed_at)}.`} Its needs become goals, and you keep the ones that fit.</Band>
        // Enrollment comes first, and the band leads to it; the plan can be written before it from any of the ways below.
        : toward && c && missing?.none ? <NextBand d={c} step={toward}>The care plan comes after enrollment and the assessment.</NextBand>
        : missing && required ? <Band mark={mark('assessment')} title={missing.none ? `Start with ${name}’s assessment` : missing.title} actions={missing.to ? <Link to={missing.to}><Button type="primary">{missing.action}</Button></Link> : undefined}>{missing.why} The plan can be written before that, but not approved.</Band>
          : <Band mark={mark('target')} title={`Write ${name}’s first care plan`} actions={<Link to={`${start}&from=template`}><Button type="primary">Choose a template</Button></Link>}>It says what {name} wants to change, and who does what for it.</Band>}
      <Panel title={signed ? 'Or start from' : toward && missing?.none ? 'Or write it early, from' : 'Start from'}><Rows label="Other ways to start" items={others.filter((x): x is RowItem => Boolean(x))} /></Panel>
    </div>
  );
}
