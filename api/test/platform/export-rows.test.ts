// Every export of more than one record says how many records left, or the privacy officer's signal for a large export misses it.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** One record, setup, totals, or a file that went to a plan by the usual way. */
const ONE = [
  'billing/month-end.ts', 'exchange/outbound.ts', 'export/bulk-fhir.ts', 'forms/pdf.ts', 'health-exchange/member.ts', 'meds/record.ts', 'messaging/email-actions.ts', 'messaging/forward.ts', 'planforms/copy-sheet.ts', 'planforms/forms.ts',
  'reports/release.ts', 'reports/required.ts', 'setup/history.ts', 'time/reports.ts', 'routes/rx.ts',
];
const ONE_LINE = ["object: 'authorization', recordId", 'Asked for an extract through the API', "object: 'claim', recordId", "object: 'claim_submission'", 'Exported the day sheet', 'PDF made: ', 'Exported the member’s health information'];

describe('exports in the audit trail', () => {
  it('say how many records left', () => {
    const src = path.resolve(import.meta.dirname, '../../src'); const missing: string[] = [];
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))) {
      const name = file.replaceAll('\\', '/'); if (ONE.some((o) => name.endsWith(o))) continue;
      const text = readFileSync(path.join(src, file), 'utf8');
      for (const call of text.matchAll(/audit\(\{(?:(?!audit\(\{)[\s\S])*?action: 'export'[\s\S]{0,300}/g)) if (!/\brows\b\s*[:,]/.test(call[0]) && !ONE_LINE.some((o) => call[0].includes(o))) missing.push(`${name}: ${call[0].slice(0, 160)}`);
    }
    expect(missing).toEqual([]);
  });
});
