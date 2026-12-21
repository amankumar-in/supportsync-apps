export default async ({ p, state, save, base }) => {
  await p.goto(`${base}/billing/claims/${state.claimId}`); await p.waitForTimeout(3500);
  await p.locator('.ant-tabs-tab').filter({ hasText: /^Submissions/ }).first().click().catch(() => undefined); await p.waitForTimeout(1200);
  const link = p.getByRole('link', { name: /BAT-/ }).first(); if (await link.count()) { await link.click(); await p.waitForTimeout(3000); }
  const m = new URL(p.url()).pathname.match(/([0-9a-f-]{36})/); if (m && /batch/.test(p.url())) { state.batchId = m[1]; save(); }
  console.log('at', new URL(p.url()).pathname.replace(/[0-9a-f-]{36}/, 'ID'));
  await p.locator('button:visible, a:visible').filter({ hasText: 'Show the file' }).first().click(); await p.waitForTimeout(2000);
  const edi = await p.locator('pre:visible').last().innerText();
  for (const seg of edi.split(/~\s*/)) if (/^(ISA|GS|ST|BHT|NM1\*(41|40|85|IL|PR|82)|N3|N4|REF|SBR|DMG|CLM|HI|SV1|DTP|LX|SE)/.test(seg)) console.log(seg.replace(/\s+/g, ' ').slice(0, 130));
};
