// The cost code of an entry. An agency without cost codes sees no field; a retired code is offered only where it already stands.
import { Form, Select } from 'antd';
import { searchBox } from '../../ui/Choose';

export interface CostCodeOption { value: string; label: string; active: boolean }
export interface CostCodeDefault { payer_id: string; program_id: string; cost_code: string }
export function CostCodeField({ codes, current }: { codes: CostCodeOption[]; current?: string | null }) {
  const offered = codes.filter((c) => c.active || c.value === current); if (!offered.length) return null;
  return <Form.Item name="cost_code" label="Cost code"><Select allowClear showSearch={searchBox(offered.length)} placeholder="None" options={offered.map((c) => ({ value: c.value, label: c.active ? c.label : `${c.label} (retired)` }))} /></Form.Item>;
}
/** The code a new entry starts with: the one set for the health plan and program, else the one of the funding source. */
export const usualCode = (defaults: CostCodeDefault[], source: { payer_id?: string | null; cost_code?: string | null } | undefined, programId: string | null | undefined): string | undefined =>
  defaults.find((d) => d.payer_id === source?.payer_id && d.program_id === programId)?.cost_code ?? source?.cost_code ?? undefined;
