// Lab panels: one order line that a lab answers with several values. The tests of each panel are the members that LOINC
// publishes for it (loinc.org/<code>/panel, read 2026-12-25): the required ones, and for the lipid panel the calculated
// LDL that labs report with it. Units are LOINC's example units; a lab's own unit and range are typed as it reported them.
import type { Item } from './clinical-orders.js';

export interface PanelPart { name: string; loinc_code: string; unit: string }
export interface Panel { name: string; loinc_code: string; /** How staff write it when the order list does not hold it. */ words: RegExp; parts: PanelPart[] }
const p = (name: string, loinc_code: string, unit: string): PanelPart => ({ name, loinc_code, unit });
const ELECTROLYTES = [p('Sodium', '2951-2', 'mmol/L'), p('Potassium', '2823-3', 'mmol/L'), p('Chloride', '2075-0', 'mmol/L'), p('Carbon dioxide, total', '2028-9', 'mmol/L')];
const BASIC = [p('Glucose', '2345-7', 'mg/dL'), p('Urea nitrogen (BUN)', '3094-0', 'mg/dL'), p('Creatinine', '2160-0', 'mg/dL'), p('Calcium', '17861-6', 'mg/dL'), ...ELECTROLYTES];
export const PANELS: Panel[] = [
  { name: 'Lipid panel', loinc_code: '24331-1', words: /\blipid\s+(panel|profile)\b/i, parts: [p('Cholesterol, total', '2093-3', 'mg/dL'), p('Triglycerides', '2571-8', 'mg/dL'), p('HDL cholesterol', '2085-9', 'mg/dL'), p('LDL cholesterol, calculated', '13457-7', 'mg/dL')] },
  { name: 'Basic metabolic panel', loinc_code: '24321-2', words: /\bbasic\s+metabolic\b|\bBMP\b/i, parts: BASIC },
  { name: 'Comprehensive metabolic panel', loinc_code: '24323-8', words: /\bcomprehensive\s+metabolic\b|\bCMP\b/i, parts: [...BASIC, p('Protein, total', '2885-2', 'g/dL'), p('Albumin', '1751-7', 'g/dL'), p('Bilirubin, total', '1975-2', 'mg/dL'), p('Alkaline phosphatase', '6768-6', 'U/L'), p('ALT', '1742-6', 'U/L'), p('AST', '1920-8', 'U/L')] },
  { name: 'Complete blood count', loinc_code: '58410-2', words: /\bcomplete\s+blood\s+count\b|\bCBC\b/i, parts: [p('White blood cells', '6690-2', '10*3/uL'), p('Red blood cells', '789-8', '10*6/uL'), p('Hemoglobin', '718-7', 'g/dL'), p('Hematocrit', '4544-3', '%'), p('MCV', '787-2', 'fL'), p('MCH', '785-6', 'pg'), p('MCHC', '786-4', 'g/dL'), p('Platelets', '777-3', '10*3/uL')] },
  { name: 'Electrolyte panel', loinc_code: '24326-1', words: /\belectrolytes?\s+panel\b/i, parts: ELECTROLYTES },
];
/** The panel an ordered line stands for: by its LOINC code, or by its name where the line has none. */
export const panelOf = (item: Pick<Item, 'name' | 'loinc_code'>): Panel | undefined => (item.loinc_code ? PANELS.find((x) => x.loinc_code === item.loinc_code?.trim()) : PANELS.find((x) => x.words.test(item.name)));
/** The lines a result is entered on: a panel brings its tests, any other line stands for itself. The range is the lab's own and stays empty for a panel's test. */
export function resultLines(items: Item[]): Array<{ test_name: string; loinc_code?: string | null; unit?: string | null; reference_range?: string | null }> {
  return items.flatMap((i) => { const panel = panelOf(i); return panel ? panel.parts.map((x) => ({ test_name: x.name, loinc_code: x.loinc_code, unit: x.unit, reference_range: null })) : [{ test_name: i.name, loinc_code: i.loinc_code ?? null, unit: i.unit ?? null, reference_range: i.reference_range ?? null }]; });
}
