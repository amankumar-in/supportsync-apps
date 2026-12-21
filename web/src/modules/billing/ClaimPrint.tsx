// Printing CMS-1500 claims: one claim or a batch, on plain paper (with the form's boxes drawn) or on pre-printed red forms
// (text only), with 4 or 12 diagnosis positions and a saved alignment per printer.
// Follows Tebra's paper claim print queue and the benchmark EHR's batch and single-claim printing (parity M-075, M-093).
// Text sits on the form's 10-characters-per-inch, 6-lines-per-inch grid; each printer gets its own offset after a test print.
import { PrinterOutlined } from '@ant-design/icons';
import { Alert, Button, Input, InputNumber, Segmented, Select, Skeleton, Space, Typography } from 'antd';
import { useQueries } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { BillingPage, count, LoadError } from './shared';

interface Line24 { line: number; '24A_from': string; '24A_to': string; '24B_place_of_service': string; '24D_procedure': string; '24D_modifiers': string[]; '24E_diagnosis_pointer': string; '24F_charges': string; '24G_units': string; '24I_id_qualifier': string; '24J_rendering_npi': string; '24J_rendering_taxonomy': string }
interface PrintData {
  insuranceType: string; insuredId: string; patientName: string; dob: string; sex: string; street: string; city: string; state: string; zip: string; phone: string; groupNumber: string; planName: string; otherPlan: boolean; note: string;
  diagnoses: string[]; resubmission: string; originalRef: string; authorization: string; taxId: string; account: string; total: string; paid: string;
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
      <At r={24} c={50} w={29}>{p.planName}</At>
      <At r={26} c={p.otherPlan ? 52 : 57}>{X}</At>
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
      <At r={56} c={23} w={14}>{p.account}</At><At r={56} c={38}>{X}</At>
      {page === pages - 1 ? <At r={56} c={52} cls="bl-pright" w={8}>{p.total.replace('.', ' ')}</At> : <At r={56} c={52}>CONTINUED</At>}
      {p.paid && page === pages - 1 && <At r={56} c={62} cls="bl-pright" w={7}>{p.paid.replace('.', ' ')}</At>}
      {p.provider.phone && <At r={57} c={66}>{p.provider.phone.slice(0, 3)} {p.provider.phone.slice(3)}</At>}
      <At r={58} c={50} w={29}>{p.provider.name}</At>
      <At r={59} c={50} w={29}>{p.provider.street}</At>
      <At r={60} c={50} w={29}>{p.provider.cityStateZip}</At>
      <At r={61} c={51}>{p.provider.npi}</At>{p.provider.taxonomy && <At r={61} c={63}>ZZ{p.provider.taxonomy}</At>}
      {pages > 1 && <At r={63} c={1}>PAGE {page + 1} OF {pages}</At>}
    </>
  );
}

export function ClaimPrintPage() {
  const [params] = useSearchParams();
  const ids = useMemo(() => (params.get('ids') ?? '').split(',').filter(Boolean).slice(0, 200), [params]);
  const [mode, setMode] = useState<'form' | 'plain'>(params.get('mode') === 'plain' ? 'plain' : 'form');
  const [dx, setDx] = useState<4 | 12>(12);
  const [profiles, setProfiles] = useState<Profile[]>(loadProfiles);
  const [profileName, setProfileName] = useState<string>(() => localStorage.getItem(`${PROFILES_KEY}-current`) ?? loadProfiles()[0]!.name);
  const [newName, setNewName] = useState('');
  const profile = profiles.find((p) => p.name === profileName) ?? profiles[0]!;
  const results = useQueries({ queries: ids.map((id) => ({ queryKey: ['billing', 'claim-cms1500', id], queryFn: () => api<Cms1500>(`/api/billing/claims/${id}/cms1500`) })) });
  useEffect(() => { localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles)); localStorage.setItem(`${PROFILES_KEY}-current`, profile.name); }, [profiles, profile.name]);
  const setOffset = (key: 'x' | 'y', value: number | null) => setProfiles((all) => all.map((p) => (p.name === profile.name ? { ...p, [key]: value ?? 0 } : p)));
  const sheetsRef = (el: HTMLDivElement | null) => { if (el) { el.style.setProperty('--ox', `${profile.x}mm`); el.style.setProperty('--oy', `${profile.y}mm`); } };
  const loading = results.some((r) => r.isLoading);
  const failed = results.find((r) => r.error);
  const tooManyDx = results.some((r) => (r.data?.print.diagnoses.length ?? 0) > 4) && dx === 4;

  return (
    <BillingPage
      title="Print claims (CMS-1500)" wide
      about={ids.length ? `${count(ids.length, 'claim')}. Payers that scan paper claims need the red pre-printed form; plain paper is for payers that accept a copy, and for your records.` : 'Choose claims on the Claims screen, then Print.'}
      actions={<Button type="primary" icon={<PrinterOutlined />} disabled={!ids.length || loading} onClick={() => window.print()}>Print</Button>}
    >
      <div className="bl-toolbar bl-no-print">
        <Segmented value={mode} onChange={(v) => setMode(v as 'form' | 'plain')} options={[{ value: 'form', label: 'On pre-printed forms (text only)' }, { value: 'plain', label: 'On plain paper (with the boxes)' }]} aria-label="Paper" />
        <Segmented value={dx} onChange={(v) => setDx(v as 4 | 12)} options={[{ value: 12, label: '12 diagnoses' }, { value: 4, label: '4 diagnoses' }]} aria-label="Diagnosis positions" />
        <Space wrap>
          <Select className="bl-filter" value={profile.name} onChange={setProfileName} aria-label="Printer" options={profiles.map((p) => ({ value: p.name, label: p.name }))} />
          <span className="bl-hint">Move right</span><InputNumber size="small" value={profile.x} onChange={(v) => setOffset('x', v)} step={0.5} min={-20} max={20} suffix="mm" aria-label="Move right (mm)" />
          <span className="bl-hint">Move down</span><InputNumber size="small" value={profile.y} onChange={(v) => setOffset('y', v)} step={0.5} min={-20} max={20} suffix="mm" aria-label="Move down (mm)" />
          <Input size="small" className="bl-filter" placeholder="Name another printer" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New printer name" />
          <Button size="small" disabled={!newName.trim() || profiles.some((p) => p.name === newName.trim())} onClick={() => { const name = newName.trim(); setProfiles((all) => [...all, { name, x: 0, y: 0 }]); setProfileName(name); setNewName(''); }}>Add printer</Button>
        </Space>
      </div>
      <Typography.Paragraph type="secondary" className="bl-no-print">Print one page on plain paper, hold it over a blank form against the light, and move the text until it sits in the boxes. The setting is kept for this printer on this computer. In the print dialog choose “Actual size” (100%), no headers or footers.</Typography.Paragraph>
      {tooManyDx && <Alert className="bl-no-print ss-gap-bottom" type="warning" showIcon title="Some claims have more than 4 diagnoses. Only the first 4 print in this layout, and pointers to E–L are left out. Use 12 positions for these claims." />}
      {failed && <LoadError error={failed.error} title="Some claims could not be loaded" />}
      {loading ? <Skeleton active /> : (
        <div className={`bl-sheets${mode === 'plain' ? ' bl-sheets-plain' : ''}`} ref={sheetsRef}>
          {results.map((r, i) => {
            if (!r.data) return null;
            const pages = Math.max(1, Math.ceil(r.data.lines.length / 6));
            return Array.from({ length: pages }, (_, pg) => (
              <div className="bl-sheet" key={`${ids[i]}-${pg}`} aria-label={`Claim ${r.data!.print.account}, page ${pg + 1}`}>
                {mode === 'plain' && <FormOutline />}
                <ClaimSheet data={r.data!} page={pg} pages={pages} dxPositions={dx} />
              </div>
            ));
          })}
        </div>
      )}
      {!ids.length && <Typography.Text type="secondary">No claims chosen.</Typography.Text>}
    </BillingPage>
  );
}
