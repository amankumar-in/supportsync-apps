// Enter several charges at the keyboard: one line per service, Tab moves through the fields and Enter in the last one starts the next line for the same
// member and day. What the member's case says (coverage, authorization, program, provider) is filled in by the server's answer. Precedent: the charge entry grid of
// the leading practice systems.
import { useQueries } from '@tanstack/react-query';
import { App, Button, Input, InputNumber } from 'antd';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { agencyToday, formatMoney } from '../../lib/format';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import { billingPost, useBillingRefresh } from './data';
import { count, errorText, paths } from './shared';
import type { Charge } from './types';

interface Line { key: number; member: string | null; from: string | null; to: string | null; code: string; modifiers: string; diagnoses: string; place: string; units: number | null; charge: number | null; note: string; error?: string; field?: string }
interface Defaults { episode_id: string | null; program_id: string | null; payer_id: string | null; site_id: string | null; place_of_service: string | null; rendering_user_id: string | null; supervising_user_id: string | null; referring_provider: { id: string } | null; coverages: Array<{ id: string; payer_id: string }>; authorizations: Array<{ id: string; payer_id: string | null; service_code: string | null }>; diagnoses: Array<{ code: string }> }
interface Preview { code: 'known' | 'unknown_code' | 'unlisted_modifiers'; name: string | null; units: number; charge: number | null; duplicates: Array<{ id: string; number: string }>; scope?: string | null }
const words = (s: string) => s.toUpperCase().split(/[\s,]+/).filter(Boolean); const CODE = /^[A-Z0-9]\d{3}[A-Z0-9]$/; const DX = /^[A-TV-Z][0-9][0-9A-Z](\.?[0-9A-Z]{1,4})?$/;
const blank = (l: Line) => !l.code.trim() && !l.modifiers.trim() && !l.diagnoses.trim() && l.units === null && l.charge === null && !l.note.trim() && !l.place.trim();
/** What is wrong with a line before it is sent, with the field it is in. The server checks everything again. */
function problem(l: Line): { field: string; error: string } | null {
  if (!l.member) return { field: 'member', error: 'Member is required.' }; if (!l.from) return { field: 'from', error: 'Date of service is required.' }; if (l.to && l.to < l.from) return { field: 'to', error: 'The last day is before the first.' };
  if (!CODE.test(l.code.trim().toUpperCase())) return { field: 'code', error: 'Enter a 5-character code.' }; const m = words(l.modifiers); if (m.length > 4 || m.some((x) => !/^[A-Z0-9]{2}$/.test(x))) return { field: 'modifiers', error: 'Enter up to 4 modifiers of 2 characters.' };
  const d = words(l.diagnoses); if (d.length > 4) return { field: 'diagnoses', error: 'Enter up to 4 diagnosis codes.' }; const bad = d.find((x) => !DX.test(x)); if (bad) return { field: 'diagnoses', error: `${bad} is not an ICD-10-CM code.` }; return l.place && !/^\d{2}$/.test(l.place) ? { field: 'place', error: 'Place of service has 2 digits.' } : null;
}
const FIELD: Record<string, string> = { member_id: 'member', service_date: 'from', service_to: 'to', service_code: 'code', modifiers: 'modifiers', diagnoses: 'diagnoses', place_of_service: 'place', units: 'units', charge: 'charge', line_note: 'note' };

export function ChargeGrid() {
  const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const next = useRef(2); const box = useRef<HTMLDivElement>(null); const [busy, setBusy] = useState(false); const [saved, setSaved] = useState<Charge[]>([]);
  const start = (key: number, like?: Line): Line => ({ key, member: like?.member ?? null, from: like?.from ?? agencyToday(), to: null, code: '', modifiers: '', diagnoses: like?.diagnoses ?? '', place: like?.place ?? '', units: null, charge: null, note: '' });
  const [lines, setLines] = useState<Line[]>([start(1)]); const put = (key: number, x: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, error: undefined, field: undefined, ...x } : l)));
  const focus = (key: number, field: string) => window.setTimeout(() => box.current?.querySelector<HTMLElement>(`[data-cell="${key}-${field}"] input, [data-cell="${key}-${field}"] textarea`)?.focus(), 30);
  const add = (like: Line) => { const key = next.current++; setLines((all) => { const i = all.findIndex((l) => l.key === like.key); return [...all.slice(0, i + 1), start(key, like), ...all.slice(i + 1)]; }); focus(key, 'code'); };
  const drop = (key: number) => setLines((all) => (all.length > 1 ? all.filter((l) => l.key !== key) : [start(next.current++)]));

  const defaults = useQueries({ queries: lines.map((l) => ({ queryKey: ['billing', 'charge-defaults', l.member, l.from], enabled: Boolean(l.member && l.from), queryFn: () => act<Defaults>('get_charge_defaults', { member_id: l.member, date: l.from }) })) });
  const asks = lines.map((l, i) => { const code = l.code.trim().toUpperCase(); const d = defaults[i]?.data; return CODE.test(code) && l.member && l.from && d ? { member_id: l.member, service_date: l.from, service_code: code, modifiers: words(l.modifiers).filter((m) => m.length === 2).slice(0, 4), units: l.units, minutes: null, payer_id: d.payer_id, program_id: d.program_id, rendering_user_id: d.rendering_user_id } : null; });
  const previews = useQueries({ queries: asks.map((a, i) => ({ queryKey: ['billing', 'charge-preview', a ?? lines[i]!.key], enabled: Boolean(a), retry: false, queryFn: () => act<Preview>('preview_charge', a!) })) });
  const filled = lines.filter((l) => !blank(l)); const amount = (l: Line, i: number) => l.charge ?? (asks[i] ? previews[i]?.data?.charge ?? null : null); const total = lines.reduce((s, l, i) => s + (blank(l) ? 0 : Number(amount(l, i) ?? 0)), 0);

  const save = async () => {
    const wrong = new Map(filled.map((l) => [l.key, problem(l)] as const)); const first = filled.find((l) => wrong.get(l.key));
    if (first) { setLines((all) => all.map((l) => ({ ...l, error: undefined, field: undefined, ...(wrong.get(l.key) ?? {}) }))); focus(first.key, wrong.get(first.key)!.field); return; }
    setBusy(true); const done: Charge[] = []; const failed = new Map<number, { error: string; field?: string }>();
    // One after the other, so that a repeated line is seen as a duplicate of the one before it.
    for (const l of filled) {
      try {
        const d = await act<Defaults>('get_charge_defaults', { member_id: l.member, date: l.from }); const code = l.code.trim().toUpperCase(); const coverage = d.coverages.find((c) => c.payer_id === d.payer_id); const fit = d.authorizations.filter((a) => (!a.payer_id || a.payer_id === d.payer_id) && (!a.service_code || a.service_code === code));
        const { charge } = await billingPost<{ charge: Charge }>('/charges', {
          member_id: l.member, service_date: l.from, service_to: l.to && l.to !== l.from ? l.to : null, service_code: code, modifiers: words(l.modifiers), diagnoses: words(l.diagnoses), ...(l.units !== null ? { units: l.units } : {}), ...(l.charge !== null ? { charge: l.charge } : {}), line_note: l.note.trim() || null, payer_id: d.payer_id, coverage_id: coverage?.id ?? null, authorization_id: fit.length === 1 ? fit[0]!.id : null,
          program_id: d.program_id, episode_id: d.episode_id, site_id: d.site_id, place_of_service: l.place || d.place_of_service, rendering_user_id: d.rendering_user_id, supervising_user_id: d.supervising_user_id, referring_provider_id: d.referring_provider?.id ?? null,
        });
        done.push(charge);
      } catch (e) { const at = e instanceof ApiError ? e.fields?.[0]?.path?.split('.')[0] : undefined; failed.set(l.key, { error: errorText(e), field: at ? FIELD[at] : undefined }); }
    }
    setBusy(false); refresh(); setSaved((s) => [...done, ...s]); const keep = filled.filter((l) => failed.has(l.key)).map((l) => ({ ...l, ...failed.get(l.key) })); const last = filled.at(-1);
    setLines(keep.length ? keep : [{ ...start(next.current++), from: last?.from ?? agencyToday() }]); if (done.length) { const held = done.filter((c) => c.status === 'held').length; message.success(`${count(done.length, 'charge')} saved${held ? `, ${held} on hold` : ''}`); } if (keep[0]) focus(keep[0].key, keep[0].field ?? 'code'); else focus(next.current - 1, 'member');
  };
  const remove = (l: Line) => (blank(l) ? drop(l.key) : modal.confirm({ title: 'Remove this line?', okText: 'Remove', onOk: () => drop(l.key) }));

  return (
    <>
      <div ref={box} className="bl-entry" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy && filled.length) { e.preventDefault(); void save(); } }}>
        {lines.map((l, i) => {
          const p = asks[i] ? previews[i]?.data : undefined; const cell = (field: string, name: string, input: React.ReactNode) => <div data-cell={`${l.key}-${field}`} className={`bl-entry-cell l-min0 is-${field}${l.field === field ? ' is-wrong' : ''}`}><label htmlFor={`e${l.key}-${field}`}>{name}</label>{input}</div>; const id = (f: string) => `e${l.key}-${f}`;
          const say = l.error ?? (p?.duplicates.length ? <>Looks like {p.duplicates.map((x) => <Link key={x.id} to={`${paths.charges}?charge=${x.id}`} target="_blank">{x.number}</Link>)}. It will be on hold until someone accepts it.</> : p?.code === 'unknown_code' ? 'This code is not in Service codes. Add it there first.' : p?.code === 'unlisted_modifiers' ? 'Service codes do not list this code with these modifiers.' : p?.scope ?? null);
          return (
            <div key={l.key} className="bl-entry-line" role="group" aria-label={`Line ${i + 1}`}>
              {cell('member', 'Member', <LookupInput id={id('member')} object="member" value={l.member ?? undefined} onChange={(v) => { put(l.key, { member: (v as string | null) ?? null }); if (v) focus(l.key, 'from'); }} placeholder="Name or number" />)}
              {cell('from', 'From', <DateInput id={id('from')} allowClear={false} value={l.from ?? undefined} onChange={(v) => put(l.key, { from: (v as string | null) ?? null })} />)}
              {cell('to', 'To', <DateInput id={id('to')} placeholder="Same day" value={l.to ?? undefined} onChange={(v) => put(l.key, { to: (v as string | null) ?? null })} />)}
              {cell('code', 'Code', <Input id={id('code')} className="bl-mono" maxLength={5} value={l.code} onChange={(e) => put(l.key, { code: e.target.value.toUpperCase() })} />)}
              {cell('modifiers', 'Modifiers', <Input id={id('modifiers')} className="bl-mono" maxLength={11} placeholder="U1 GQ" value={l.modifiers} onChange={(e) => put(l.key, { modifiers: e.target.value.toUpperCase() })} />)}
              {cell('diagnoses', 'Diagnoses', <Input id={id('diagnoses')} className="bl-mono" placeholder={defaults[i]?.data?.diagnoses.slice(0, 2).map((x) => x.code).join(' ') || 'Z59.00'} value={l.diagnoses} onChange={(e) => put(l.key, { diagnoses: e.target.value.toUpperCase() })} />)}
              {cell('place', 'Place', <Input id={id('place')} className="bl-mono" maxLength={2} inputMode="numeric" placeholder={defaults[i]?.data?.place_of_service ?? ''} value={l.place} onChange={(e) => put(l.key, { place: e.target.value.replace(/\D/g, '') })} />)}
              {cell('units', 'Units', <InputNumber id={id('units')} className="ss-full" min={0.01} max={9999} controls={false} placeholder={p ? String(p.units) : ''} value={l.units} onChange={(v) => put(l.key, { units: v })} />)}
              {cell('charge', 'Amount', <InputNumber id={id('charge')} className="ss-full" min={0} precision={2} prefix="$" controls={false} placeholder={p?.charge !== null && p?.charge !== undefined ? p.charge.toFixed(2) : ''} value={l.charge} onChange={(v) => put(l.key, { charge: v })} />)}
              {cell('note', 'Line note', <Input id={id('note')} maxLength={80} value={l.note} onChange={(e) => put(l.key, { note: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); add(l); } }} />)}
              <Button type="text" className="bl-entry-drop" icon={<Icon name="trash" />} aria-label={`Remove line ${i + 1}`} onClick={() => remove(l)} />
              {say && <p role={l.error ? 'alert' : undefined} className={`bl-entry-say l-warn l-span l-m0${l.error ? ' is-wrong' : ''}`}>{say}</p>}
            </div>
          );
        })}
      </div>
      <div className="l-mid l-flex l-g16 ss-gap-top"><Button icon={<Icon name="plus" />} onClick={() => add(lines.at(-1)!)}>Add line</Button><span className="ss-toolbar-spacer" />{filled.length > 0 && <b className="ss-num">{formatMoney(total)}</b>}<Button type="primary" loading={busy} disabled={!filled.length} onClick={() => void save()}>{filled.length ? `Save ${count(filled.length, 'charge')}` : 'Save charges'}</Button></div>
      {saved.length > 0 && <p className="bl-entry-saved">Saved now {saved.map((c) => <Link key={c.id} to={`${paths.charges}?charge=${c.id}`}>{c.number}{c.status === 'held' ? ' (on hold)' : ''}</Link>)}</p>}
    </>
  );
}
