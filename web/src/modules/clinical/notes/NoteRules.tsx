// What the agency's rules ask of a note, drawn beside the page: copied text to confirm, the member website, the safety plan, and the pick lists of the
// clinical sections with the person's favorites first.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Dropdown, Tooltip } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Side } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../api';
import type { NoteRow, NoteView } from './data';
import type { NoteDraft } from './useNoteDraft';

export function CopiedText({ view, work, edit }: { view: NoteView; work: NoteDraft; edit: boolean }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState<string | null>(null); const from = view.rules.copied?.from; const sections = work.note.copied_fields?.sections ?? []; if (!sections.length) return null;
  const say = async (key: string, confirmed: boolean) => { setBusy(key); try { if (!(await work.save())) return; const r = await act<{ version: string; copied_fields: NoteRow['copied_fields'] }>('confirm_copied_section', { note_id: view.note.id, section: key, confirmed }); work.adopt(r.version, { copied_fields: r.copied_fields }); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  return <Side title={`Copied from ${from || 'an earlier note'}`}><p className="nt-hint">Check each part and say that it is still right.</p>{sections.map((s) => <Checkbox key={s.key} className="nt-copied" checked={s.confirmed} disabled={!edit || busy !== null} onChange={(e) => void say(s.key, e.target.checked)}>{s.label}</Checkbox>)}</Side>;
}

export function Sharing({ view, work }: { view: NoteView; work: NoteDraft }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const s = view.rules.sharing; const withheld = work.note.portal_withheld_reason ?? null; if ((!s.typeShares && !withheld) || !view.note.member_id) return null; const reasons = (picklist('note_withhold_reason')?.options ?? []).filter((o) => o.active !== false);
  const choose = async (reason: string | null) => { try { if (!(await work.save())) return; const r = await act<{ version: string }>('set_note_sharing', { note_id: view.note.id, withheld_reason: reason }); work.adopt(r.version, { portal_withheld_reason: reason }); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Side title="Member website" extra={s.canChange && !work.note.sensitive && <Dropdown trigger={['click']} menu={{ items: withheld ? [{ key: 'y', label: 'Share it again', onClick: () => void choose(null) }] : reasons.map((r) => ({ key: r.value, label: `Do not share: ${r.label}`, onClick: () => void choose(r.value) })) }}><Button type="link" size="small">Change</Button></Dropdown>}>
      <p className="pl-step"><span><b>{work.note.sensitive ? 'Not shared: the note is restricted' : withheld ? 'Not shared' : view.note.status === 'draft' ? 'Shared with the member after it is signed' : 'The member can read it'}</b>{withheld && <span>{reasons.find((r) => r.value === withheld)?.label ?? withheld}</span>}</span></p>
    </Side>
  );
}
export const SafetyPlan = ({ view }: { view: NoteView }) => (view.rules.safetyPlan ? <Side title="Safety plan"><p className="pl-step"><span><b><Link to={`/forms/responses/${view.rules.safetyPlan.id}`} target="_blank">{view.rules.safetyPlan.number}</Link></b><span>{formatDate(view.rules.safetyPlan.on)}</span></span></p></Side> : null);

interface PickList { key: string; label: string; options: Array<{ value: string; label: string; favorite: 'mine' | 'agency' | null }>; mine: string[] }
const PICKS = ['clinical', 'pick-lists'];
export function usePicks(on: boolean) { return useQuery({ queryKey: PICKS, queryFn: () => act<{ lists: PickList[] }>('list_clinical_picks', {}), enabled: on, staleTime: 5 * 60_000 }); }
/** Checkboxes with a star: what a person uses most stands first. */
export function Picks({ list, value, onChange }: { list: string; value: string[]; onChange: (v: string[]) => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const one = usePicks(true).data?.lists.find((l) => l.key === list); if (!one) return null;
  const star = async (v: string) => { try { const r = await act<{ lists: PickList[] }>('set_pick_favorites', { list, values: one.mine.includes(v) ? one.mine.filter((x) => x !== v) : [...one.mine, v], scope: 'me' }); client.setQueryData(PICKS, r); } catch (e) { void message.error(errorText(e)); } };
  return <div className="nt-picks">{one.options.map((o) => <div key={o.value}><Checkbox checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))}>{o.label}</Checkbox><Tooltip title={o.favorite === 'mine' ? 'Take out of my favorites' : 'Add to my favorites'}><Button type="text" size="small" className={o.favorite === 'mine' ? 'is-mine' : undefined} icon={<Icon name="star" />} aria-pressed={o.favorite === 'mine'} aria-label={`Favorite: ${o.label}`} onClick={() => void star(o.value)} /></Tooltip></div>)}</div>;
}
