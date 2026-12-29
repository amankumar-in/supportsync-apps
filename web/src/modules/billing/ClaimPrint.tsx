// Printing CMS-1500 and UB-04 claims: one claim or a batch, on plain paper (with the form's boxes drawn) or on pre-printed red forms
// (text only), with 4 or 12 diagnosis positions and a saved alignment per printer.
// Follows Tebra's paper claim print queue and the benchmark EHR's batch and single-claim printing (parity M-075, M-093).
// Text sits on the form's 10-characters-per-inch, 6-lines-per-inch grid; each printer gets its own offset after a test print.
import { Button, Form, InputNumber, Input, Modal, Select, Skeleton } from 'antd';
import { useQueries } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Notice, Page } from '../../ui/Page';
import { formatDate } from '../../lib/format';
import { count, LoadError, money, paths } from './shared';

interface Line24 { line: number; '24A_from': string; '24A_to': string; '24B_place_of_service': string; '24D_procedure': string; '24D_modifiers': string[]; '24E_diagnosis_pointer': string; '24F_charges': string; '24G_units': string; '24_shaded'?: string; '24I_id_qualifier': string; '24J_rendering_npi': string; '24J_rendering_taxonomy': string }
interface PrintData {
  insuranceType: string; insuredId: string; patientName: string; dob: string; sex: string; street: string; city: string; state: string; zip: string; phone: string; groupNumber: string; planName: string; otherPlan: boolean; note: string;
  claimCodes: string; otherClaimId: { type: string; value: string }; facilityId: string; billingId: string; noAssignment: boolean; referring: { name: string; npi: string; type: string; id: string };
  signature?: string; diagnoses: string[]; resubmission: string; originalRef: string; authorization: string; taxId: string; account: string; total: string; paid: string;
  provider: { name: string; street: string; cityStateZip: string; phone: string; npi: string; taxonomy: string }; carrier: { name: string; address: string };
}
interface Cms1500 { print: PrintData; lines: Line24[] }
interface Profile { name: string; x: number; y: number }

const PROFILES_KEY = 'bl-print-profiles';
const loadProfiles = (): Profile[] => { try { const v = JSON.parse(localStorage.getItem(PROFILES_KEY) ?? '[]') as Profile[]; return Array.isArray(v) && v.length ? v : [{ name: 'Default printer', x: 0, y: 0 }]; } catch { return [{ name: 'Default printer', x: 0, y: 0 }]; } };

/** One piece of text at a line and column of the form grid. Positions are set as CSS variables, never inline styles. */
function At({ r, c, w, children, cls }: { r: number; c: number; w?: number; children: ReactNode; cls?: string }) {
  return <span className={`bl-p${cls ? ` ${cls}` : ''}`} ref={(el) => { if (el) { el.style.setProperty('--r', String(r)); el.style.setProperty('--c', String(c)); if (w) el.style.setProperty('--w', String(w)); } }}>{children}</span>;
}
const X = 'X';
const mmddyy = (v: string) => v.replace(/\D/g, '').replace(/^(\d{2})(\d{2})\d{2}(\d{2})$/, '$1 $2 $3');

/** Boxes and labels for plain paper: the form's layout drawn in black, so the claim can be read and mailed where a plain copy is accepted. */
function FormOutline() {
  const box = (r: number, c: number, h: number, w: number, label: string) => <span key={`${r}-${c}-${label}`} className="bl-p bl-pbox" ref={(el) => { if (el) { el.style.setProperty('--r', String(r - 0.55)); el.style.setProperty('--c', String(c - 0.4)); el.style.setProperty('--h', String(h)); el.style.setProperty('--w', String(w)); } }}><span className="bl-plabel">{label}</span></span>;
  return (
    <>
      <At r={5} c={1} cls="bl-ptitle">HEALTH INSURANCE CLAIM FORM · APPROVED BY NUCC 02/12 · PLAIN-PAPER COPY</At>
      {box(8, 1, 2, 48, '1. MEDICARE  MEDICAID  TRICARE  CHAMPVA  GROUP  FECA  OTHER')}{box(8, 49, 2, 30, '1a. INSURED’S I.D. NUMBER')}
      {box(10, 1, 2, 29, '2. PATIENT’S NAME')}{box(10, 30, 2, 19, '3. BIRTH DATE · SEX')}{box(10, 49, 2, 30, '4. INSURED’S NAME')}
      {box(12, 1, 6, 29, '5. PATIENT’S ADDRESS · CITY · STATE · ZIP · PHONE')}{box(12, 30, 2, 19, '6. RELATIONSHIP TO INSURED')}{box(12, 49, 6, 30, '7. INSURED’S ADDRESS')}
      {box(18, 1, 8, 29, '9. OTHER INSURED · 9a · 9d')}{box(18, 30, 8, 19, '10. CONDITION RELATED TO')}{box(18, 49, 8, 30, '11. GROUP · 11a · 11b · 11c · 11d')}
      {box(28, 1, 4, 48, '12. PATIENT’S SIGNATURE')}{box(28, 49, 4, 30, '13. INSURED’S SIGNATURE')}
      {box(32, 1, 4, 48, '14–17b')}{box(32, 49, 4, 30, '16 · 18')}{box(36, 1, 2, 48, '19. ADDITIONAL CLAIM INFORMATION')}{box(36, 49, 2, 30, '20. OUTSIDE LAB')}
      {box(38, 1, 4, 48, '21. DIAGNOSIS (ICD IND. 0)')}{box(38, 49, 2, 30, '22. RESUBMISSION CODE · ORIGINAL REF. NO.')}{box(40, 49, 2, 30, '23. PRIOR AUTHORIZATION NUMBER')}
      {box(43, 1, 13, 78, '24. A DATES · B POS · C EMG · D CPT/HCPCS MODIFIER · E POINTER · F CHARGES · G UNITS · H EPSDT · I ID QUAL · J RENDERING PROVIDER ID')}
      {box(56, 1, 2, 22, '25. FEDERAL TAX I.D.')}{box(56, 23, 2, 15, '26. PATIENT’S ACCOUNT NO.')}{box(56, 38, 2, 11, '27. ACCEPT ASSIGNMENT?')}{box(56, 49, 2, 12, '28. TOTAL CHARGE')}{box(56, 61, 2, 10, '29. AMOUNT PAID')}{box(56, 71, 2, 8, '30. RSVD')}
      {box(58, 1, 5, 22, '31. SIGNATURE OF PHYSICIAN OR SUPPLIER')}{box(58, 23, 5, 26, '32. SERVICE FACILITY')}{box(58, 49, 5, 30, '33. BILLING PROVIDER INFO & PH #')}
    </>
  );
}

function ClaimSheet({ data, page, pages, dxPositions }: { data: Cms1500; page: number; pages: number; dxPositions: 4 | 12 }) {
  const p = data.print;
  const lines = data.lines.slice(page * 6, page * 6 + 6);
  const type: Record<string, number> = { Medicare: 1, Medicaid: 8, Tricare: 15, CHAMPVA: 24, 'Group health plan': 31, FECA: 39, Other: 45 };
  const dxCols = [3, 16, 29, 42];
  return (
    <>
      <At r={2} c={50} w={30}>{p.carrier.name}</At>
      {p.carrier.address && <At r={3} c={50} w={30}>{p.carrier.address}</At>}
      <At r={8} c={type[p.insuranceType] ?? 45}>{X}</At>
      <At r={8} c={50} w={28}>{p.insuredId}</At>
      <At r={10} c={1} w={28}>{p.patientName}</At>
      <At r={10} c={31}>{p.dob}</At>
      {p.sex && <At r={10} c={p.sex === 'M' ? 42 : 47}>{X}</At>}
      <At r={10} c={50} w={29}>{p.patientName}</At>
      <At r={12} c={1} w={28}>{p.street}</At>
      <At r={12} c={33}>{X}</At>
      <At r={12} c={50} w={29}>{p.street}</At>
      <At r={14} c={1} w={24}>{p.city}</At><At r={14} c={26}>{p.state}</At>
      <At r={14} c={50} w={23}>{p.city}</At><At r={14} c={74}>{p.state}</At>
      <At r={16} c={1}>{p.zip}</At>{p.phone && <At r={16} c={15}>{p.phone.slice(0, 3)} {p.phone.slice(3)}</At>}
      <At r={16} c={50}>{p.zip}</At>
      <At r={18} c={50} w={29}>{p.groupNumber}</At>
      <At r={20} c={35}>{X}</At><At r={22} c={35}>{X}</At><At r={24} c={35}>{X}</At>
      <At r={20} c={53}>{p.dob}</At>{p.sex && <At r={20} c={p.sex === 'M' ? 68 : 75}>{X}</At>}
      {p.otherClaimId.value && <><At r={22} c={50}>{p.otherClaimId.type}</At><At r={22} c={53} w={26}>{p.otherClaimId.value}</At></>}
      <At r={24} c={50} w={29}>{p.planName}</At>
      {p.claimCodes && <At r={26} c={30} w={19}>{p.claimCodes}</At>}<At r={26} c={p.otherPlan ? 52 : 57}>{X}</At>
      {p.signature && <><At r={30} c={7} w={27}>{p.signature}</At><At r={30} c={56} w={22}>{p.signature}</At><At r={61} c={1} w={21}>{p.signature}</At></>}
      {p.referring.id && <><At r={33} c={29}>{p.referring.type}</At><At r={33} c={32} w={17}>{p.referring.id}</At></>}
      {p.referring.name && <><At r={34} c={1}>DN</At><At r={34} c={4} w={24}>{p.referring.name}</At><At r={34} c={32}>{p.referring.npi}</At></>}
      {p.note && <At r={36} c={1} w={47}>{p.note}</At>}
      <At r={36} c={57}>{X}</At>
      <At r={37} c={38}>0</At>
      {p.diagnoses.slice(0, dxPositions).map((d, i) => <At key={d + i} r={38 + Math.floor(i / 4)} c={dxCols[i % 4]!}>{d}</At>)}
      {p.resubmission && <At r={38} c={50}>{p.resubmission}</At>}{p.originalRef && <At r={38} c={62} w={17}>{p.originalRef}</At>}
      {p.authorization && <At r={40} c={50} w={29}>{p.authorization}</At>}
      {lines.map((l, i) => {
        const r = 44 + i * 2;
        const pointer = dxPositions === 4 ? l['24E_diagnosis_pointer'].split('').filter((x) => 'ABCD'.includes(x)).join('') : l['24E_diagnosis_pointer'];
        return (
          <span key={l.line}>
            {l['24J_rendering_taxonomy'] && <><At r={r - 1} c={65}>{l['24I_id_qualifier']}</At><At r={r - 1} c={68}>{l['24J_rendering_taxonomy']}</At></>}
            {l['24_shaded'] && <At r={r - 1} c={1}>{l['24_shaded']}</At>}
            <At r={r} c={1}>{mmddyy(l['24A_from'])}</At><At r={r} c={10}>{mmddyy(l['24A_to'])}</At><At r={r} c={19}>{l['24B_place_of_service']}</At>
            <At r={r} c={25}>{l['24D_procedure']}</At>
            {l['24D_modifiers'].slice(0, 4).map((m, k) => <At key={m + k} r={r} c={32 + k * 3}>{m}</At>)}
            <At r={r} c={45}>{pointer.slice(0, 4)}</At>
            <At r={r} c={50} cls="bl-pright" w={8}>{l['24F_charges'].replace('.', ' ')}</At>
            <At r={r} c={60}>{l['24G_units']}</At>
            <At r={r} c={68}>{l['24J_rendering_npi']}</At>
          </span>
        );
      })}
      <At r={56} c={1}>{p.taxId}</At><At r={56} c={18}>{X}</At>
      <At r={56} c={23} w={14}>{p.account}</At><At r={56} c={p.noAssignment ? 43 : 38}>{X}</At>
      {page === pages - 1 ? <At r={56} c={52} cls="bl-pright" w={8}>{p.total.replace('.', ' ')}</At> : <At r={56} c={52}>CONTINUED</At>}
      {p.paid && page === pages - 1 && <At r={56} c={62} cls="bl-pright" w={7}>{p.paid.replace('.', ' ')}</At>}
      {p.provider.phone && <At r={57} c={66}>{p.provider.phone.slice(0, 3)} {p.provider.phone.slice(3)}</At>}
      <At r={58} c={50} w={29}>{p.provider.name}</At>
      <At r={59} c={50} w={29}>{p.provider.street}</At>
      <At r={60} c={50} w={29}>{p.provider.cityStateZip}</At>
      <At r={61} c={51}>{p.provider.npi}</At>{p.billingId && <At r={61} c={63}>{p.billingId}</At>}{p.facilityId && <At r={61} c={34}>{p.facilityId}</At>}
      {pages > 1 && <At r={63} c={1}>PAGE {page + 1} OF {pages}</At>}
    </>
  );
}

interface Ub04Print { sheets: Array<Array<{ row: number; col: number; text: string; right?: boolean }>> }
/** What the payers before decided on this claim, for the next payer. */
interface Benefits { payer: string; claim: string; payer_claim: string | null; member: string; member_id: string | null; payments: Array<{ date: string | null; reference: string | null; number: string }>; lines: Array<{ service_date: string; code: string; charged: number; allowed: number | null; paid: number; member: number; adjustments: Array<{ code: string; amount: number }>; remarks: string[] }>; codes: Array<{ code: string; text: string }>; totals: { charged: number; paid: number; member: number } }
type Printed = { /** A copy of a claim that was already sent. */ copy?: boolean; benefits?: Benefits[] | null } & ({ kind: 'cms1500'; data: Cms1500 } | { kind: 'ub04'; data: Ub04Print; account: string });
const CopyMark = () => <span className="bl-copy-mark">Copy of submitted claim</span>;

/** The UB-04 on plain paper: its rows named by form locator, so a plain copy can be read. */
function Ub04Outline() {
  const box = (r: number, c: number, h: number, w: number, label: string) => <span key={`${r}-${c}`} className="bl-p bl-pbox" ref={(el) => { if (el) { el.style.setProperty('--r', String(r + 0.2)); el.style.setProperty('--c', String(c - 0.3)); el.style.setProperty('--h', String(h)); el.style.setProperty('--w', String(w)); } }}><span className="bl-plabel">{label}</span></span>;
  return (
    <>
      {box(0.1, 1, 4.4, 25, '1 PROVIDER')}{box(0.1, 26, 4.4, 25, '2 PAY-TO')}{box(0.1, 51, 2.4, 30.5, '3a PATIENT CONTROL · 3b MEDICAL RECORD · 4 TYPE OF BILL')}{box(2.5, 51, 2, 30.5, '5 FED. TAX NO. · 6 STATEMENT PERIOD')}
      {box(4.5, 1, 2, 30, '8 PATIENT NAME')}{box(4.5, 31, 2, 50.5, '9 PATIENT ADDRESS')}
      {box(6.5, 1, 2, 80.5, '10 BIRTH DATE · 11 SEX · 12–15 ADMISSION · 16 DHR · 17 STAT · 18–28 CONDITION CODES · 29 ACDT')}
      {box(8.5, 1, 3, 39.5, '31–34 OCCURRENCE CODES AND DATES')}{box(8.5, 40.5, 3, 41, '35–36 OCCURRENCE SPANS · 37')}
      {box(11.8, 1, 5.5, 41.5, '38 RESPONSIBLE PARTY')}{box(11.8, 42.5, 5.5, 39, '39–41 VALUE CODES AND AMOUNTS')}
      {box(17.3, 1, 24.5, 80.5, '42 REV. CD. · 43 DESCRIPTION · 44 HCPCS · 45 SERV. DATE · 46 UNITS · 47 TOTAL CHARGES · 48 NON-COVERED')}
      {box(41.8, 1, 4, 80.5, '50 PAYER · 51 HEALTH PLAN ID · 52–53 · 54 PRIOR PAYMENTS · 55 EST. AMOUNT DUE · 56 NPI')}
      {box(45.8, 1, 4, 80.5, '58 INSURED’S NAME · 59 · 60 INSURED’S ID · 61–62 GROUP')}{box(49.8, 1, 3.4, 80.5, '63 AUTHORIZATION · 64 DOCUMENT CONTROL NUMBER · 65 EMPLOYER')}
      {box(53.2, 1, 1.8, 80.5, '')}{box(55, 1, 1.6, 80.5, '')}{box(56.6, 1, 6.8, 50, '74 PROCEDURES · 80 REMARKS · 81CC')}{box(56.6, 51, 6.8, 30.5, '76 · 77 · 78–79')}
    </>
  );
}

function BenefitsSheet({ b }: { b: Benefits }) {
  return (
    <article className="bl-doc ss-box bl-doc-page">
      <header className="bl-doc-head"><strong className="bl-doc-agency">Explanation of benefits from {b.payer}</strong><div className="bl-doc-meta"><div>Claim {b.claim}</div>{b.payer_claim && <div>Payer claim {b.payer_claim}</div>}<div>{b.member}{b.member_id ? `, ${b.member_id}` : ''}</div>{b.payments.map((p) => <div key={p.number}>Paid {formatDate(p.date)}{p.reference ? `, ${p.reference}` : ''}</div>)}</div></header>
      <table className="bl-doc-table"><thead><tr><th>Service</th><th>Code</th><th>Adjustments</th><th className="bl-num">Charged</th><th className="bl-num">Allowed</th><th className="bl-num">Paid</th><th className="bl-num">Member</th></tr></thead>
        <tbody>{b.lines.map((l, i) => <tr key={i}><td>{formatDate(l.service_date)}</td><td>{l.code}</td><td>{l.adjustments.map((a) => <div key={a.code}>{a.code} {money(a.amount)}</div>)}{l.remarks.length > 0 && <div>{l.remarks.join(', ')}</div>}</td><td className="bl-num">{money(l.charged)}</td><td className="bl-num">{l.allowed === null ? '' : money(l.allowed)}</td><td className="bl-num">{money(l.paid)}</td><td className="bl-num">{money(l.member)}</td></tr>)}
          <tr><td colSpan={3}><b>Total</b></td><td className="bl-num"><b>{money(b.totals.charged)}</b></td><td /><td className="bl-num"><b>{money(b.totals.paid)}</b></td><td className="bl-num"><b>{money(b.totals.member)}</b></td></tr></tbody></table>
      {b.codes.length > 0 && <div>{b.codes.map((c) => <div key={c.code} className="l-quiet l-tiny"><b>{c.code}</b> {c.text}</div>)}</div>}
    </article>
  );
}

export function ClaimPrintPage() {
  const [params] = useSearchParams();
  const ids = useMemo(() => (params.get('ids') ?? '').split(',').filter(Boolean).slice(0, 200), [params]);
  const submission = params.get('submission');
  const [mode, setMode] = useState<'form' | 'plain'>(params.get('mode') === 'plain' ? 'plain' : 'form');
  const [dx, setDx] = useState<4 | 12>(12);
  const [profiles, setProfiles] = useState<Profile[]>(loadProfiles);
  const [profileName, setProfileName] = useState<string>(() => localStorage.getItem(`${PROFILES_KEY}-current`) ?? loadProfiles()[0]!.name);
  const [aligning, setAligning] = useState(false);
  const profile = profiles.find((p) => p.name === profileName) ?? profiles[0]!;
  const results = useQueries({ queries: submission ? [{ queryKey: ['billing', 'submission-copy', submission], queryFn: () => api<Printed>(`/api/billing/submissions/${submission}/copy`) }] : ids.map((id) => ({ queryKey: ['billing', 'claim-print', id], queryFn: () => api<Printed>(`/api/billing/claims/${id}/print`) })) });
  useEffect(() => { localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles)); localStorage.setItem(`${PROFILES_KEY}-current`, profile.name); }, [profiles, profile.name]);
  const sheetsRef = (el: HTMLDivElement | null) => { if (el) { el.style.setProperty('--ox', `${profile.x}mm`); el.style.setProperty('--oy', `${profile.y}mm`); } };
  const loading = results.some((r) => r.isLoading);
  const failed = results.find((r) => r.error);
  const anyUb = results.some((r) => r.data?.kind === 'ub04');
  const anyCms = results.some((r) => r.data?.kind === 'cms1500');
  const tooManyDx = results.some((r) => (r.data?.kind === 'cms1500' ? r.data.data.print.diagnoses.length : 0) > 4) && dx === 4;

  return (
    <Page className="bl-print-page">
      <Head title="Print claims" about={submission ? 'Copy of what was sent' : ids.length > 1 ? count(ids.length, 'claim') : undefined} back={{ to: ids.length === 1 ? paths.claim(ids[0]!) : paths.claims, label: ids.length === 1 ? 'Claim' : 'Claims' }}
        actions={<><Button onClick={() => setAligning(true)}>Printer</Button><Button type="primary" icon={<Icon name="print" />} disabled={!results.length || loading} onClick={() => window.print()}>Print</Button></>} />
      <div className="bl-no-print">
        <Notice of={[tooManyDx && { tone: 'warn', title: 'Some claims have more than 4 diagnoses', why: 'The others are left out. Choose 12 diagnoses to print them all.' }]} />
        <div className="ss-list-toolbar">
          <Choose label="Paper" options={[{ value: 'form', label: 'Red form' }, { value: 'plain', label: 'Plain paper' }]} value={mode} onChange={setMode} />
          {(anyCms || !anyUb) && <Choose label="Diagnoses" options={[{ value: 12, label: '12 diagnoses' }, { value: 4, label: '4 diagnoses' }]} value={dx} onChange={setDx} />}
        </div>
      </div>
      {failed && <LoadError error={failed.error} title="Could not load some claims" />}
      {loading ? <Skeleton active /> : (
        <div className={`bl-sheets${mode === 'plain' ? ' bl-sheets-plain' : ''}`} ref={sheetsRef}>
          {results.map((r, i) => {
            if (!r.data) return null;
            if (r.data.kind === 'ub04') {
              const { data, account } = r.data;
              return data.sheets.map((cells, pg) => (
                <div className="bl-sheet" key={`${ids[i]}-${pg}`} aria-label={`Claim ${account}, page ${pg + 1}`}>
                  {mode === 'plain' && <Ub04Outline />}{r.data?.copy && <CopyMark />}
                  {cells.map((c, k) => (c.right ? <At key={k} r={c.row} c={c.col - 10} w={11} cls="bl-pright">{c.text}</At> : <At key={k} r={c.row} c={c.col}>{c.text}</At>))}
                </div>
              ));
            }
            const form = r.data.data;
            const pages = Math.max(1, Math.ceil(form.lines.length / 6));
            return Array.from({ length: pages }, (_, pg) => (
              <div className="bl-sheet" key={`${ids[i]}-${pg}`} aria-label={`Claim ${form.print.account}, page ${pg + 1}`}>
                {mode === 'plain' && <FormOutline />}{r.data?.copy && <CopyMark />}
                <ClaimSheet data={form} page={pg} pages={pages} dxPositions={dx} />
              </div>
            ));
          })}
        </div>
      )}
      {!loading && results.flatMap((r, i) => (r.data?.benefits ?? []).map((b) => <BenefitsSheet key={`${ids[i]}-${b.claim}`} b={b} />))}
      {!results.length && <Nothing title="No claims chosen" />}
      {aligning && <PrinterDialog profiles={profiles} current={profile} onChange={(all, name) => { setProfiles(all); setProfileName(name); }} onClose={() => setAligning(false)} />}
    </Page>
  );
}

/** Each printer pulls paper in a little differently: its own shift, kept on this computer. */
function PrinterDialog({ profiles, current, onChange, onClose }: { profiles: Profile[]; current: Profile; onChange: (all: Profile[], name: string) => void; onClose: () => void }) {
  const [form] = Form.useForm<Profile>(); const [at, setAt] = useState<string>(current.name); const fresh = at === NEW;
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; const one = { name: v.name.trim(), x: v.x ?? 0, y: v.y ?? 0 }; onChange(fresh ? [...profiles, one] : profiles.map((p) => (p.name === at ? one : p)), one.name); onClose(); };
  return (
    <Modal open width={480} title="Printer" onCancel={onClose} destroyOnHidden footer={<div className="bl-dialog-foot"><span>{!fresh && profiles.length > 1 && <Button type="text" danger onClick={() => { const left = profiles.filter((p) => p.name !== at); onChange(left, left[0]!.name); onClose(); }}>Remove printer</Button>}</span><Button onClick={onClose}>Cancel</Button><Button type="primary" onClick={() => void save()}>Use this printer</Button></div>}>
      <Form form={form} layout="vertical" initialValues={current} requiredMark="optional">
        <Form.Item label="Printer" required><Select aria-label="Printer" value={at} onChange={(v: string) => { setAt(v); form.setFieldsValue(profiles.find((p) => p.name === v) ?? { name: '', x: 0, y: 0 }); }} options={[...profiles.map((p) => ({ value: p.name, label: p.name })), { value: NEW, label: 'Another printer' }]} /></Form.Item>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }, { validator: (_, v?: string) => (profiles.some((p) => p.name === v?.trim() && p.name !== at) ? Promise.reject(new Error('There is already a printer with this name.')) : Promise.resolve()) }]}><Input maxLength={60} /></Form.Item>
        <div className="bl-two"><Form.Item name="x" label="Move right" required><InputNumber className="ss-full" step={0.5} min={-20} max={20} suffix="mm" /></Form.Item><Form.Item name="y" label="Move down" required extra="Less than 0 moves up."><InputNumber className="ss-full" step={0.5} min={-20} max={20} suffix="mm" /></Form.Item></div>
      </Form>
    </Modal>
  );
}
const NEW = '+new';

