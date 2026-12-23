import { describe, expect, it } from 'vitest';
import { textToPdfWithAnchors } from '../../src/modules/documents/pdf.js';

describe('signature lines on a made document', () => {
  it('never leaves a page that holds only signature lines, at any length of text', async () => {
    for (let lines = 8; lines <= 120; lines += 1) {
      const body = Array.from({ length: lines }, (_, i) => `Line ${i + 1} of the agreement.`).join('\n\n');
      const { anchors } = await textToPdfWithAnchors({ agencyName: 'ZZTEST Agency', title: 'ZZTEST', body: `# ZZTEST\n\n${body}`, signatureLines: ['ZZTEST One', 'ZZTEST Two'] });
      // The first line on a page stands below some text, not at the head of the page.
      const first = anchors.filter((a, i) => i === 0 || a.page !== anchors[i - 1]!.page);
      for (const a of first) expect(a.signature.y, `${lines} lines, page ${a.page}`).toBeGreaterThan(0.125);
    }
  }, 60_000);
});
