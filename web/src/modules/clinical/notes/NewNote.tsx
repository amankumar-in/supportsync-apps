// Start a note: choose the member, episode, type, template and date. "quick" is the short phone path.
import { CopyOutlined, FormOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Input, InputNumber, Radio, Select, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { DateInput, LookupInput, PicklistInput } from '../../../platform/FieldInput';
import { cPost, errorText, useMemberEpisodes, useToday } from '../api';
import { PageHead, memberPath } from '../shared';
import { useNoteTemplates, type NoteRow } from './data';
import { Field } from './EditorParts';

export function NewNote() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { can, option } = useMeta();
  const { message } = App.useApp();
  const today = useToday();
  const quick = params.get('quick');
  const attempt = quick === 'attempt';
  const [memberId, setMemberId] = useState<string | null>(params.get('member'));
  const [episodeId, setEpisodeId] = useState<string | null>(params.get('episode'));
  const [type, setType] = useState<string | null>(params.get('type') ?? (attempt ? 'outreach' : quick ? 'phone_contact' : null));
  const [templateId, setTemplateId] = useState<string | null>(params.get('template'));
  const [serviceDate, setServiceDate] = useState<string | null>(today);
  const [method, setMethod] = useState<string | null>(attempt ? 'phone' : null);
  const [outcome, setOutcome] = useState<string>(attempt ? 'attempted' : 'completed');
  const [text, setText] = useState('');
  const [minutes, setMinutes] = useState<number | null>(null);
  const [busy, setBusy] = useState<'new' | 'copy' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const member = useRecord('member', memberId ?? undefined);
  const episodes = useMemberEpisodes(memberId ?? undefined);
  const templates = useNoteTemplates();
  const openEpisodes = useMemo(() => (episodes.data ?? []).filter((e) => !e.closed_on), [episodes.data]);

  // The member's open episode is chosen for them; a note belongs to one episode.
  useEffect(() => {
    if (!episodes.data) return;
    if (episodeId && episodes.data.some((e) => e.id === episodeId)) return;
    setEpisodeId(openEpisodes[0]?.id ?? null);
  }, [episodes.data, openEpisodes, episodeId]);

  const templateOptions = useMemo(() => {
    const forms = templates.data?.forms ?? [];
    const fits = (types: string[] | null) => Boolean(type && types?.includes(type));
    return [...forms].sort((a, b) => Number(fits(b.note_types)) - Number(fits(a.note_types)) || a.name.localeCompare(b.name))
      .map((f) => ({ value: f.id, label: f.name, description: f.description, suggested: fits(f.note_types) }));
  }, [templates.data, type]);
  // When the type has its own template, offer it first; the person can still change it.
  useEffect(() => {
    if (quick || params.get('template')) return;
    const suggested = templateOptions.find((t) => t.suggested);
    setTemplateId(suggested?.value ?? null);
  }, [type, templateOptions, quick, params]);

  if (!can('note.create')) return <div className="ss-page"><Alert type="warning" showIcon title="Your role does not allow you to write notes." /></div>;

  const ready = Boolean(memberId && type && serviceDate && (!quick || method));
  const create = async () => {
    setBusy('new'); setError(null);
    try {
      const body: Record<string, unknown> = { member_id: memberId, episode_id: episodeId, type, service_date: serviceDate };
      if (templateId && !quick) body.template_form_id = templateId;
      if (quick) Object.assign(body, { contact_method: method, encounter_status: outcome, narrative: text.trim() || null, duration_minutes: minutes, ...(outcome !== 'completed' ? { billable: false } : {}) });
      const result = await cPost<{ note: NoteRow }>('/notes', body);
      if (quick) message.success('Saved as a draft. Finish and sign it when you can.');
      navigate(`/notes/${result.note.id}`, { replace: true });
    } catch (e) { setError(errorText(e, 'The note could not be started.')); } finally { setBusy(null); }
  };
  const copyForward = async () => {
    setBusy('copy'); setError(null);
    try {
      const result = await cPost<{ note: NoteRow; copied: string[]; from: { number: string } }>('/notes/copy-forward', { memberId, serviceDate: serviceDate ?? undefined });
      message.info(`Started from note ${result.from.number}. The carried-forward parts are marked: check each one.`);
      navigate(`/notes/${result.note.id}`, { replace: true });
    } catch (e) { setError(errorText(e, 'The earlier note could not be copied.')); } finally { setBusy(null); }
  };
  const back = memberId && params.get('member') ? memberPath(memberId) : '/notes';
  const title = attempt ? 'Log a contact attempt' : quick ? 'Quick note' : 'New note';

  return (
    <div className="ss-page cln-new">
      <PageHead title={title} kind="Notes" back={back} sub={quick ? 'Saved as a draft. You can finish and sign it later on any device.' : 'Choose who and what the note is about. You can change these while you write.'} />
      <Card className="cl-card cln-new-card">
        <div className="cl-stack">
          <Field label="Member" id="cln-new-member" required>
            <LookupInput key={`${memberId}-${member.data?._name ?? ''}`} id="cln-new-member" object="member" value={memberId ?? undefined} initialLabel={member.data?._name ?? undefined} onChange={(v) => { setMemberId(v ?? null); setEpisodeId(null); }} />
          </Field>
          {memberId && (
            <Field label="Episode" id="cln-new-episode" hint={episodes.data && !episodes.data.length ? 'This member has no episode. The note is saved on the member only.' : 'The program enrollment this contact belongs to.'}>
              <Select
                id="cln-new-episode" className="ss-full" allowClear loading={episodes.isLoading} value={episodeId ?? undefined} onChange={(v) => setEpisodeId(v ?? null)} placeholder="No episode"
                options={(episodes.data ?? []).map((e) => ({ value: e.id, label: `${e._name ?? 'Episode'} · ${e._labels?.program_id ?? 'Program'} · ${option('episode_stage', e.stage)?.label ?? String(e.stage ?? '')}${e.closed_on ? ' (closed)' : ''}` }))}
              />
            </Field>
          )}
          <div className="cln-grid">
            <Field label="Type of note" id="cln-new-type" required><PicklistInput id="cln-new-type" picklist="note_type" value={type ?? undefined} onChange={(v) => setType((v as string) ?? null)} /></Field>
            <Field label="Date of service" id="cln-new-date" required><DateInput id="cln-new-date" value={serviceDate ?? undefined} onChange={setServiceDate} /></Field>
          </div>
          {quick ? (
            <>
              <Field label="How" id="cln-new-method" required><PicklistInput id="cln-new-method" picklist="outreach_method" value={method ?? undefined} onChange={(v) => setMethod((v as string) ?? null)} /></Field>
              <div className="cln-field">
                <span className="cln-field-label" id="cln-new-outcome-l">Did the contact happen?</span>
                <Radio.Group aria-labelledby="cln-new-outcome-l" className="cl-choices cl-form-touch" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                  {[['completed', 'Yes, we talked or met'], ['attempted', 'Tried, did not reach them'], ['no_show', 'No-show'], ['cancelled', 'Cancelled']].map(([value, label]) => <Radio key={value} value={value} className="cl-choice">{label}</Radio>)}
                </Radio.Group>
              </div>
              <Field label="What happened" id="cln-new-text"><Input.TextArea id="cln-new-text" autoSize={{ minRows: 3, maxRows: 10 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={attempt ? 'For example: called the mobile number, left a voicemail asking for a call back.' : undefined} /></Field>
              {outcome === 'completed' && <Field label="Minutes" id="cln-new-minutes" hint="Only what you type is kept. Add start and end times when you finish the note."><InputNumber id="cln-new-minutes" className="cln-minutes" min={0} max={1440} inputMode="numeric" value={minutes} onChange={setMinutes} /></Field>}
            </>
          ) : (
            <div className="cln-field">
              <span className="cln-field-label" id="cln-new-template-l">Template</span>
              <Radio.Group aria-labelledby="cln-new-template-l" className="cln-templates" value={templateId ?? ''} onChange={(e) => setTemplateId(e.target.value || null)}>
                <Radio value="" className="cl-choice"><span className="cln-template"><strong>No template</strong><span className="cl-muted">What happened, the member’s response and the plan, as free text.</span></span></Radio>
                {templateOptions.map((t) => <Radio key={t.value} value={t.value} className="cl-choice"><span className="cln-template"><strong>{t.label}</strong>{t.suggested && <Typography.Text type="success" className="cl-small"> Suggested for this type</Typography.Text>}<span className="cl-muted">{t.description}</span></span></Radio>)}
              </Radio.Group>
            </div>
          )}
          {error && <Alert type="error" showIcon title={error} />}
          <div className="cln-new-actions">
            <Button type="primary" size="large" icon={<FormOutlined />} loading={busy === 'new'} disabled={!ready || busy === 'copy'} onClick={() => void create()}>{quick ? 'Save draft' : 'Start writing'}</Button>
            {!quick && <Button size="large" icon={<CopyOutlined />} loading={busy === 'copy'} disabled={!memberId || busy === 'new'} onClick={() => void copyForward()}>Start from my last note for this member</Button>}
          </div>
          {!quick && <Typography.Text type="secondary" className="cl-small">Starting from your last note carries forward only the parts your agency allows (never the text of what happened). Each carried-forward part is marked and must be checked before signing.</Typography.Text>}
        </div>
      </Card>
    </div>
  );
}
