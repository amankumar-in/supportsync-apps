// What stands beside one filled-in form: its result over time, the check of what a member answered, a clinician's word on a screening, the level of care and the substance use offer.
import { App, Button, Checkbox, Input, Modal, Radio, Select, Space } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { FieldValue } from '../../../platform/FieldValue';
import { Rows } from '../../../ui/Cards';
import { Facts, Panel } from '../../../ui/Page';
import { TimeChart } from '../../../ui/TimeChart';
import { act as runAction } from '../../cards/data';
import { cPost, errorText, useClinical, useClinicalReference, type ResponseView, type ScorePoint } from '../api';
import { isEmpty, isInput, tr } from '../forms-eval';
import { FormRenderer } from '../FormRenderer';
import { inSentence, shortDay } from './assessment-data';

/** The same tool over time: a chart from the second day on. Scores of one day are said in words, since a chart of them would be one upright line. */
export function Trend({ memberId, formKey, name, responseId }: { memberId: string; formKey: string; name: string; responseId: string }) {
  const q = useClinical<{ points: ScorePoint[] }>(['scores', memberId, formKey], memberId && formKey ? `/members/${memberId}/scores/${formKey}` : null);
  const points = (q.data?.points ?? []).filter((p) => p.total_score !== null).map((p) => ({ id: p.id, on: p.administered_on.slice(0, 10), value: Number(p.total_score), means: p.score_band }));
  if (points.length < 2) return null;
  const days = [...new Map(points.map((p) => [p.on, p])).values()];
  return <Panel title="Over time">{days.length > 1 && <TimeChart label={`${name}: scores over time`} whole height={160} lines={[{ name, points: days }]} />}<Rows items={[...points].reverse().slice(0, 4).map((p, i) => ({ key: p.id ?? String(i), day: p.on, past: true, title: `${p.value}${p.means ? `, ${inSentence(p.means)}` : ''}`, note: p.id === responseId ? 'This one' : undefined, to: p.id && p.id !== responseId ? `/forms/responses/${p.id}` : undefined }))} /></Panel>;
}

/** A form the member filled in through a link. What goes into the member's record is ticked line by line, with what the record says now; every other answer is
 *  only read. Each answer is drawn as the form draws it, so that no stored value reaches the screen. */
export function VerifyDialog({ view, called, onDone, onClose }: { view: ResponseView; called: string; onDone: (next: ResponseView) => void; onClose: () => void }) {
  const { message } = App.useApp();
  const { object, field: fieldOf } = useMeta();
  const r = view.response; const def = view.definition; const answers = r.answers ?? {};
  const member = useRecord('member', r.member_id); const episode = useRecord('episode', (r.episode_id as string | null) ?? undefined);
  const [busy, setBusy] = useState(false); const [chosen, setChosen] = useState<string[] | null>(null);
  const places = def.pages.flatMap((page) => page.sections.flatMap((section) => section.fields.map((f) => ({ page, section, f }))));
  const answered = places.filter(({ f }) => isInput(f) && !isEmpty(answers[f.key]));
  const targets = (key: string) => (def.writeback ?? []).filter((m) => m.field === key).map((m) => {
    const [type, ...rest] = m.target.split('.'); const property = rest.join('.'); const held = (type === 'member' ? member.data : type === 'episode' ? episode.data : null) as RecordRow | null | undefined; const known = fieldOf(type!, property);
    return { ...m, known, held, name: `${object(type!)?.label ?? type}: ${known?.label ?? property}`, has: !isEmpty(held?.[property]) };
  });
  const updates = answered.filter(({ f }) => targets(f.key).length); const others = answered.filter(({ f }) => !targets(f.key).length);
  // Ticked at the start: what the form itself would have saved. What needs a person to accept it, or would replace a value it should not, is left to the person.
  const accept = chosen ?? updates.filter(({ f }) => targets(f.key).every((t) => t.mode === 'overwrite' || (t.mode === 'if_empty' && !t.has))).map(({ f }) => f.key);
  const drawn = ({ page, section, f }: (typeof places)[number]) => <FormRenderer def={{ ...def, instructions: undefined, pages: [{ ...page, title: undefined, sections: [{ ...section, title: undefined, description: undefined, collapsible: false, fields: [f] }] }] }} answers={answers} lang="en" readOnly idPrefix={`vf-${f.key}`} />;
  return (
    <Modal open title={`Check what ${called} answered`} okText="These answers are right" confirmLoading={busy} okButtonProps={{ disabled: member.isLoading }} onCancel={onClose} width={640} wrapClassName="rs-open" destroyOnHidden
      onOk={async () => { setBusy(true); try { onDone(await cPost<ResponseView>(`/responses/${r.id}/verify`, { acceptFields: accept })); } catch (e) { void message.error(errorText(e)); setBusy(false); } }}>
      {updates.length > 0 && <>
        <h3 className="rs-verify-head">Updates the record</h3>
        <ul className="rs-verify l-list">{updates.map((place) => (
          <li key={place.f.key}>
            <Checkbox checked={accept.includes(place.f.key)} onChange={(e) => setChosen(e.target.checked ? [...accept, place.f.key] : accept.filter((k) => k !== place.f.key))} aria-label={`Update the record with: ${tr(place.f.label)}`} />
            <div>{drawn(place)}{targets(place.f.key).map((t) => <p key={t.target} className="l-quiet">{t.name}. Now: {t.has && t.known ? <FieldValue field={t.known} record={t.held!} compact /> : 'not recorded'}</p>)}</div>
          </li>
        ))}</ul>
      </>}
      {others.length > 0 && <>
        <h3 className="rs-verify-head">{updates.length ? 'View only' : 'Answers'}</h3>
        <ul className="rs-verify l-list">{others.map((place) => <li key={place.f.key}><div>{drawn(place)}</div></li>)}</ul>
      </>}
    </Modal>
  );
}

/** DHCS adult and youth screening: a practitioner of a license type the state lists may override the result, with a reason. */
export function ScreeningOverride({ open, onClose, responseId, override, onDone }: { open: boolean; onClose: () => void; responseId: string; override: Record<string, unknown> | null; onDone: (patch: Record<string, unknown>) => void }) {
  const ref = useClinicalReference();
  const { can } = useMeta();
  const { message } = App.useApp();
  const [reason, setReason] = useState<'HIGHER' | 'LOWER'>();
  const [rationale, setRationale] = useState('');
  const license = useClinical<{ license: { type: string; standing: string } | null }>(['override-license'], can('notes.sign') ? '/override-license' : null);
  const o = ref.data?.screeningOverride;
  return (
    <>
      {override && <Panel title="Clinical override"><p><b>{override.outcome === 'refer_mhp' ? 'Refer to the county mental health plan' : 'Refer to the health plan'}</b></p><p>{String(override.rationale ?? '')}</p><p className="l-quiet">{[override.by_name, override.practitioner_type].filter(Boolean).map(String).join(', ')}</p></Panel>}
      <Modal open={open} title="Override screening result" okText="Save override" footer={license.data && !license.data.license ? <Button type="primary" onClick={onClose}>Close</Button> : undefined} okButtonProps={{ disabled: !reason || rationale.trim().length < 10 }} onCancel={onClose} destroyOnHidden
        onOk={async () => { try { const r = await cPost<{ response: Record<string, unknown> }>(`/responses/${responseId}/override`, { reason, rationale }); onDone(r.response); onClose(); } catch (e) { void message.error(errorText(e)); } }}>
        {license.data && !license.data.license ? <p>An override needs a verified license of a type the state lists. Your staff record has none. An administrator adds it to your staff profile.</p> : <Space orientation="vertical" className="ss-full">
          <span className="l-quiet">{license.data?.license ? `${license.data.license.type}, ${license.data.license.standing}` : ''}</span>
          <Radio.Group value={reason} onChange={(e) => setReason(e.target.value)} className="cl-stack-radio">
            {Object.entries(o?.reasons ?? {}).map(([k, v]) => <Radio key={k} value={k}>{v.text}</Radio>)}
          </Radio.Group>
          <Input.TextArea placeholder="Rationale" value={rationale} onChange={(e) => setRationale(e.target.value)} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} aria-label="Rationale" />
        </Space>}
      </Modal>
    </>
  );
}

export type SudState = { state: 'offered' | 'accepted' | 'declined'; at: string; by_name: string };
const SUD_WORDS = { offered: 'Offered', accepted: 'Accepted', declined: 'Declined' } as const;
/** A substance use answer is not scored: the assessment referral is offered once and the answer recorded. */
export function SudOffer({ responseId, offer, onDone }: { responseId: string; offer: SudState | null; onDone: (patch: Record<string, unknown>) => void }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const set = async (state: string) => { try { onDone(await cPost<Record<string, unknown>>(`/responses/${responseId}/substance-referral`, { state })); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Panel title="Substance use assessment referral">
      <p className={offer ? undefined : 'l-quiet'}>{offer ? `${SUD_WORDS[offer.state]}, ${offer.by_name}, ${formatDateTime(offer.at)}` : 'Offer the referral and record the answer'}</p>
      {can('form_response.edit') && (!offer || offer.state === 'offered') && <Space wrap>
        {!offer && <Button onClick={() => void set('offered')}>Offered</Button>}
        <Button onClick={() => void set('accepted')}>Accepted</Button>
        <Button onClick={() => void set('declined')}>Declined</Button>
      </Space>}
    </Panel>
  );
}

export type LevelOfCare = { recommended: string; chosen?: string; reason?: string | null; by_name?: string; at?: string };
/** The level the tool recommends and the level a clinician chose, both kept. */
export function LevelBlock({ responseId, held, levels, onDone }: { responseId: string; held: LevelOfCare; levels: string[]; onDone: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<string>();
  const [reason, setReason] = useState('');
  const differs = Boolean(level) && level !== held.recommended;
  return (
    <Panel title="Level of care">
      <Facts items={[['Recommended', held.recommended], ['Clinician’s level', held.chosen ? `${held.chosen}, ${held.by_name ?? ''} ${shortDay(held.at)}` : 'Not recorded'], held.reason ? ['Reason', held.reason] : null]} />
      {can('notes.sign') && <Button data-saves onClick={() => { setLevel(held.chosen ?? held.recommended); setReason(held.reason ?? ''); setOpen(true); }}>Record level of care</Button>}
      <Modal open={open} title="Record level of care" okText="Record level of care" okButtonProps={{ disabled: !level || (differs && !reason.trim()) }} onCancel={() => setOpen(false)} destroyOnHidden
        onOk={async () => { try { await runAction('record_level_of_care', { response_id: responseId, level, reason: differs ? reason : undefined }); setOpen(false); onDone(); } catch (e) { void message.error(errorText(e)); } }}>
        <Space orientation="vertical" className="ss-full">
          <Select className="ss-full" aria-label="Level of care" value={level} onChange={setLevel} options={levels.map((l) => ({ value: l, label: l }))} />
          {differs && <Input.TextArea placeholder="Reason" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} />}
        </Space>
      </Modal>
    </Panel>
  );
}
