// "Add charge" and "Correct claim" on a member's Charges and payments place (design/member-pages). The first enters a service by hand with what the case, the coverage and the authorization already say;
// every other field stands behind "All fields". The second makes the corrected claim after a plan did not pay; it is checked and sent from the claim, as every claim is. Precedent: athenaOne.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Radio, Select, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate, formatMoney, wholeDates } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords, useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { Ways } from '../../ui/Actions';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { NewChargeDrawer } from './ChargeForm';
import { plainReason } from './plain-reasons';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { paths } from './shared';
import type { ClaimDetail } from './types';
import '../../styles/charges-member.css';

interface Defaults {
  member_pays?: boolean; episode_id: string | null; program_id: string | null; payer_id: string | null; site_id: string | null; place_of_service: string | null; rendering_user_id: string | null; supervising_user_id: string | null; referring_provider: { id: string } | null;
  coverages: Array<{ id: string; payer_id: string; payer: string }>; authorizations: Array<{ id: string; number: string; payer_id: string | null; service_code: string | null; units_authorized: number | null; units_used: number | null }>;
}
interface Preview { units: number | null; charge: number | null; priced: boolean; duplicates: Array<{ id: string; number: string }> }
interface Values { service?: string; service_date: string; minutes?: number; units?: number; rendering_user_id?: string; paid_by?: string }
interface CodeRow extends RecordRow { code?: string; modifiers?: string | null; description?: string | null }
const NONE = 'none'; const MEMBER = 'member';
const said = (e: unknown) => (e instanceof Error ? e.message : 'This was not saved.');
const words = (name: string, note?: string) => <span className="ch-choice"><b>{name}</b>{note && <small>{note}</small>}</span>;

export function AddChargePanel({ memberId, onClose }: { memberId: string; onClose: () => void }) {
  const { message, modal } = App.useApp(); const { can } = useMeta(); const refresh = useBillingRefresh(); const phone = useSize() === 'phone'; const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [full, setFull] = useState(false); const [search, setSearch] = useState('');
  const day = Form.useWatch('service_date', form) ?? agencyToday(); const service = Form.useWatch('service', form); const minutes = Form.useWatch('minutes', form); const units = Form.useWatch('units', form); const who = Form.useWatch('rendering_user_id', form); const paidBy = Form.useWatch('paid_by', form);
  const d = useQuery({ queryKey: ['billing', 'charge-defaults', memberId, day], queryFn: () => act<Defaults>('get_charge_defaults', { member_id: memberId, date: day }) }).data;
  const codes = useQuery({ queryKey: ['records', 'service_code', 'pick', search], queryFn: () => listRecords('service_code', { q: search || undefined, pageSize: 30, sort: [{ field: 'code', dir: 'asc' }] }) });
  useEffect(() => {
    if (!d) return;
    if (!form.isFieldTouched('rendering_user_id')) form.setFieldValue('rendering_user_id', d.rendering_user_id ?? undefined);
    if (!form.isFieldTouched('paid_by')) form.setFieldValue('paid_by', d.coverages.find((c) => c.payer_id === d.payer_id)?.id ?? (d.member_pays ? MEMBER : d.coverages[0]?.id ?? NONE));
  }, [d, form]);
  const [code, modifiers] = service ? [service.split('|')[0]!, service.split('|')[1]!.split(/[\s,]+/).filter(Boolean)] : ['', []];
  const coverage = d?.coverages.find((c) => c.id === paidBy);
  // Two coverages with one payer would read alike, with the same authorization under both: then each says what is its own.
  const onFile = useRecords('coverage', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], pageSize: 50 }, can('coverage.view')).data?.records;
  const own = (id: string, at: number) => {
    const r = onFile?.find((x) => x.id === id); const from = r?.effective_date ? formatDate(r.effective_date) : ''; const to = r?.end_date ? formatDate(r.end_date) : '';
    return [`Coverage ${Number(r?.rank) || at + 1}`, from && to ? `${from} to ${to}` : from ? `from ${from}` : to ? `until ${to}` : '', Number(r?.share_of_cost) > 0 ? `share of cost ${formatMoney(Number(r!.share_of_cost))}` : ''].filter(Boolean).join(', ');
  };
  const authFor = (payer: string) => { const fit = (d?.authorizations ?? []).filter((a) => (!a.payer_id || a.payer_id === payer) && (!a.service_code || !code || a.service_code === code)); return fit.length === 1 ? fit[0] : undefined; };
  const auth = coverage && authFor(coverage.payer_id);
  const given = d ? { member_id: memberId, service_date: day, service_code: code, modifiers, minutes: minutes ?? null, payer_id: coverage?.payer_id ?? null, coverage_id: coverage?.id ?? null, authorization_id: auth?.id ?? null, program_id: d.program_id, episode_id: d.episode_id, site_id: d.site_id, place_of_service: d.place_of_service, rendering_user_id: who ?? null } : null;
  const ask = given && code ? { ...given, units: units ?? null } : null; const key = JSON.stringify(ask);
  const [asked, setAsked] = useState(ask); useEffect(() => { const t = setTimeout(() => setAsked(JSON.parse(key) as typeof ask), 300); return () => clearTimeout(t); }, [key]);
  const preview = useQuery({ queryKey: ['billing', 'charge-preview', asked], enabled: Boolean(asked), retry: false, queryFn: () => act<Preview>('preview_charge', asked!) }); const p = ask ? preview.data : undefined;

  const leave = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard this charge?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async () => {
    if (!(await form.validateFields().catch(() => null)) || !given) return;
    setBusy(true);
    try {
      const body = { ...given, ...(units !== undefined && units !== null ? { units } : {}), supervising_user_id: d!.supervising_user_id, referring_provider_id: d!.referring_provider?.id ?? null, ...(paidBy === NONE ? { no_claim: true } : {}), ...(paidBy === MEMBER ? { member_pays: true } : {}) };
      await billingPost('/charges', Object.fromEntries(Object.entries(body).filter(([, x]) => x !== null)));
      void message.success('Charge added'); refresh(); onClose();
    } catch (e) { void message.error(said(e)); setBusy(false); }
  };
  if (full) return <NewChargeDrawer open memberId={memberId} onClose={onClose} />;
  const seen = new Set<string>();
  const options = ((codes.data?.records ?? []) as CodeRow[]).map((c) => ({ value: `${c.code ?? ''}|${String(c.modifiers ?? '').trim()}`, label: String(c.name ?? c.description ?? c.code) })).filter((o) => !o.value.startsWith('|') && !seen.has(o.value) && Boolean(seen.add(o.value)));
  const left = (a: NonNullable<typeof auth>) => (a.units_authorized !== null ? `, ${Math.max(0, Number(a.units_authorized) - Number(a.units_used ?? 0))} units left` : '');
  return (
    <Drawer open rootClassName="sec-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={leave} title="Add charge" footer={<div className="sec-foot"><Button onClick={leave}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Add charge</Button></div>}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ service_date: agencyToday() }} onFinish={() => void save()}>
        <Form.Item name="service" label="Service" rules={[{ required: true, message: 'Service is required.' }]}><Select showSearch={{ filterOption: false, onSearch: setSearch }} loading={codes.isFetching} options={options} /></Form.Item>
        <div className="ch-pair">
          <Form.Item name="service_date" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput what="Date" max="today" /></Form.Item>
          <Form.Item name="minutes" label="Minutes" extra={p?.priced && p.units !== null ? `${p.units} ${p.units === 1 ? 'unit' : 'units'}` : undefined}><InputNumber min={0} max={1440} className="ss-full" /></Form.Item>
        </div>
        {p && !p.priced && <Form.Item name="units" label="Units" rules={[{ required: true, message: 'Units is required.' }]}><InputNumber min={0} max={999} className="ss-full" /></Form.Item>}
        <Form.Item name="rendering_user_id" label="Who did it"><UserInput /></Form.Item>
        {d && <Form.Item name="paid_by" label="Paid by"><Radio.Group className="ch-paid" options={[
          ...d.coverages.map((c, at) => {
            const a = authFor(c.payer_id); const twice = d.coverages.filter((x) => x.payer_id === c.payer_id).length > 1;
            return { value: c.id, label: words(c.payer, [twice ? own(c.id, at) : '', a ? `Authorization ${a.number}${left(a)}` : ''].filter(Boolean).join('. ') || undefined) };
          }),
          ...(d.member_pays ? [{ value: MEMBER, label: words('The member') }] : []), { value: NONE, label: words('Not billed', 'Kept for the record only') },
        ]} /></Form.Item>}
      </Form>
      {p?.duplicates.length ? <Notice of={[{ tone: 'warn', title: 'A charge for this service and day is already on file' }]} /> : null}
      {p && p.charge !== null && can('rate.view') && <p className="ch-totals"><b>Charge</b><b>{formatMoney(p.charge)}</b></p>}
      <Ways items={[{ key: 'all', label: 'All fields', run: () => setFull(true) }]} />
    </Drawer>
  );
}

export function CorrectClaimPanel({ claimId, onClose }: { claimId: string; onClose: () => void }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const refresh = useBillingRefresh(); const phone = useSize() === 'phone'; const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ number: string; reason: string; member?: string; payerNumber?: string }>();
  const q = useBilling<ClaimDetail>(['claim', claimId], `/claims/${claimId}`); const d = q.data;
  const work = d?.workItems.find((w) => w.status !== 'closed') ?? d?.workItems[0]; const official = (work?.payer_reason_text ?? d?.rejection[0]?.text ?? '').replace(/\bId\b/g, 'ID').replace(/^[A-Z]{2}-?\w+\s+/, '').replace(/\.$/, '');
  const reason = plainReason(work?.payer_reason_codes) ?? official; const [wording, setWording] = useState(false); const { can } = useMeta();
  const claim = d?.claim as (ClaimDetail['claim'] & { authorization_number?: string | null; payer_claim_number?: string | null }) | undefined;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v || !claim) return;
    setBusy(true);
    try {
      // The member ID comes from the coverage, so it is put right there first and the new claim takes it from it.
      const memberId = v.member?.trim();
      if (memberId && memberId !== memberNow && claim.coverage_id) await api(`/api/o/coverage/${claim.coverage_id}`, { method: 'PATCH', json: { member_number_text: memberId } });
      // A rejected claim was never taken in by the plan, so the same claim goes back to draft. Any other one is replaced by a new claim that names the plan’s number.
      const { results } = await billingPost<{ results: Array<{ ok: boolean; message: string | null; newClaimId?: string | null }> }>('/claims/rebill', { reason: v.reason.trim(), rows: [{ claimId, type: claim.status === 'rejected' ? 'resend' : 'corrected', payerClaimNumber: claim.payer_claim_number ?? (v.payerNumber?.trim() || null) }] });
      const made = results[0]; if (!made?.ok || !made.newClaimId) throw new Error(made?.message ?? 'The corrected claim was not made.');
      // A number is changed on the new draft: the claim that went out stays as it was.
      const number = v.number?.trim() ?? ''; if (v.number !== undefined && number !== (claim.authorization_number ?? '')) { try { await api(`/api/o/claim/${made.newClaimId}`, { method: 'PATCH', json: { authorization_number: number || null } }); } catch (e) { void message.error(`${said(e)} Enter the authorization number on the new claim.`); } }
      void message.success(claim.status === 'rejected' ? `${claim.number} is a draft again. Check it and send it.` : 'Corrected claim made. Check it and send it.'); refresh(); onClose(); navigate(paths.claim(made.newClaimId));
    } catch (e) { void message.error(said(e)); setBusy(false); }
  };
  const dayOf = (v: string) => formatDate(v).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');
  const units = (d?.lines ?? []).reduce((n, l) => n + Number(l.units), 0);
  // A claim that left without its number gets the one of the authorization its service stands on, and says whose it is.
  // (`d.document` is the claim as it was sent, so the number is read from the authorization itself.)
  const ids = [...new Set((d?.lines ?? []).map((l) => l.authorization_id).filter(Boolean))] as string[];
  const authQ = useRecord('authorization', claim && !claim.authorization_number && ids.length === 1 ? ids[0] : undefined); const auth = authQ.data;
  const known = String(auth?.plan_reference ?? '') || null; const missing = Boolean(known);
  const given = auth && known ? String(auth.decision_on ?? auth.start_date ?? '').slice(0, 10) : '';
  const from = given ? `From the authorization of ${formatDate(given).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '')}` : undefined;
  const short = missing && /authorization number/i.test(official) ? 'Authorization number missing' : reason; const payer = claim?._labels?.payer_id ?? d?.document.payer.name;
  // The claim's lines carry no names, so the name is read from the service itself; several people are read on the claim.
  const staff = [...new Set((d?.lines ?? []).map((l) => String(l.rendering_user_id ?? '')).filter(Boolean))];
  const one = useRecord('service_line', staff.length === 1 ? d?.lines.find((l) => l.rendering_user_id)?.id : undefined);
  const did = staff.length > 1 ? `${staff.length} people` : one.data?._labels?.rendering_user_id ?? '';
  // Which part of the claim the answer is about, read from its codes and words. When it names none, every part is shown.
  const answer = `${work?.payer_reason_codes ?? d?.rejection[0]?.text ?? ''} ${official}`.toUpperCase();
  const codes = String(work?.payer_reason_codes ?? '').toUpperCase().split(/[\s|,;]+/).map((c) => c.replace(/^(CO|PR|OA|PI|CR)-?/, ''));
  const is = (words: RegExp, ...of: string[]) => words.test(answer) || codes.some((c) => of.includes(c));
  const person = is(/PROVIDER|\bNPI\b/, 'A7:562', '185', '206', '207', '208', 'B7', '183', '184', '170');
  const named = {
    authorization: is(/AUTHORI[SZ]ATION|REFERRAL NUMBER/, '197', '198', '39', '210', '284', '302'), person,
    member: !person && is(/\bID NUMBER\b|MEMBER ID|SUBSCRIBER|INSURED|A7:153/, '31', '140'),
    date: is(/DATE OF SERVICE|SERVICE DATE/, '26', '27', '29', '110', '200'), service: is(/PROCEDURE|MODIFIER|SERVICE CODE/, '4', '5', '181', '182', '189'), minutes: is(/\bUNITS?\b|MINUTES/, '119', '151', '152', '222'),
  };
  const none = !Object.values(named).some(Boolean); const show = (k: keyof typeof named) => none || named[k];
  const lines = d?.lines ?? []; const each = (of: (l: (typeof lines)[number]) => string) => [...new Set(lines.map(of).filter(Boolean))].join(', ');
  const facts = ([['date', 'Date of service', each((l) => formatDate(l.service_date))], ['service', 'Service', each((l) => [l.service_code, l.modifier_1].filter(Boolean).join(' '))], ['minutes', 'Minutes', each((l) => (l.minutes ? `${l.minutes}` : ''))], ['person', 'Who did it', did]] as const).filter(([k]) => show(k));
  // The number on the coverage now: the claim keeps the one it went out with, which may have been put right since.
  const mayMember = Boolean(claim?.coverage_id) && can('coverage.edit'); const cover = useRecord('coverage', mayMember ? claim?.coverage_id ?? undefined : undefined);
  const memberNow = String(cover.data?.member_number_text ?? d?.document.subscriber.memberId ?? '');
  return (
    <Drawer open rootClassName="sec-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={onClose} title="Correct claim" footer={<div className="sec-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" disabled={!d || authQ.isLoading || cover.isLoading} loading={busy} onClick={() => void save()}>Make corrected claim</Button></div>}>
      {!d || !claim || authQ.isLoading || cover.isLoading || one.isLoading ? (q.error ? <Notice of={[{ tone: 'bad', title: said(q.error), action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} /> : <Skeleton active />) : <>
        {(reason || work) && <section className="ch-why" role="status">
          <h3><Icon name="warning" size={20} />{short || 'The plan did not pay'}</h3>
          <p>{wholeDates([work?.received_on && `${payer ?? 'The plan'} answered on ${dayOf(work.received_on)}.`, work?.deadline && `Correct it by ${dayOf(work.deadline)}.`].filter(Boolean).join(' '))}</p>
          {official && official !== short && <Button type="link" aria-expanded={wording} onClick={() => setWording(!wording)}>Plan’s wording</Button>}
          {wording && <p>{wholeDates([work?.payer_reason_codes, official].filter(Boolean).join(' '))}</p>}
        </section>}
        <Form form={form} layout="vertical" requiredMark={false} initialValues={{ number: claim.authorization_number || known || '', reason: '', member: memberNow }} onFinish={() => void save()}>
          {none && work && <p>The plan’s answer names no part of the claim. Check each one.</p>}
          {show('member') && mayMember && <Form.Item name="member" label="Member ID" extra="Saved on the coverage"><Input autoComplete="off" spellCheck={false} /></Form.Item>}
          {show('member') && !mayMember && <p className="ch-totals"><b>Member ID</b><b>{memberNow || 'Not recorded'}</b></p>}
          {show('authorization') && <Form.Item name="number" label="Authorization number" extra={from && wholeDates(from)}><Input autoComplete="off" spellCheck={false} /></Form.Item>}
          {claim.status !== 'rejected' && !claim.payer_claim_number && <Form.Item name="payerNumber" label="Plan’s claim number" rules={[{ required: true, whitespace: true, message: 'Plan’s claim number is required.' }]}><Input autoComplete="off" spellCheck={false} maxLength={50} /></Form.Item>}
          {facts.map(([k, label, value]) => <p key={k} className="ch-totals"><b>{label}</b><b>{wholeDates(value || 'Not recorded')}</b></p>)}
          {facts.length > 0 && !none && <p>Change it on the new claim before you send it.</p>}
          <Form.Item name="reason" label="Why it is corrected" rules={[{ required: true, whitespace: true, message: 'Why it is corrected is required.' }]}><Input.TextArea placeholder="What you changed" autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} /></Form.Item>
        </Form>
        {lines.length > 1 && lines.map((l) => <p key={l.id} className="ch-visit"><span>{wholeDates([formatDate(l.service_date), l.minutes ? `${l.minutes} min` : '', `${Number(l.units)} ${Number(l.units) === 1 ? 'unit' : 'units'}`].filter(Boolean).join(', '))}</span><span>{formatMoney(l.charge)}</span></p>)}
        <p className="ch-totals"><b>{lines.length > 1 ? `${lines.length} visits` : wholeDates(formatDate(claim.service_from))}{units ? `, ${units} ${units === 1 ? 'unit' : 'units'}` : ''}</b><b>{formatMoney(claim.total_charge)}</b></p>
      </>}
    </Drawer>
  );
}
