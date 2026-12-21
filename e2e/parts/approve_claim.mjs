export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/billing/claims/${state.claimId}`); await p.waitForTimeout(4000);
  await p.locator('button:visible').filter({ hasText: /^Approve/ }).first().click(); await p.waitForTimeout(1500);
  const d = p.locator('.ant-modal:visible').last();
  const reasons = await d.locator('textarea:visible, input[type=text]:visible').all(); console.log('reason boxes:', reasons.length);
  const why = ['ZZTEST: the demo administrator has no NPI; the claim reports the billing provider only.', 'ZZTEST: the demo administrator’s staff type was set for the walk-through; no license is needed for non-clinical staff.'];
  for (const [i, r] of reasons.entries()) await r.fill(why[i] ?? why[0]);
  for (const c of await d.locator('.ant-checkbox-wrapper:visible').all()) await c.click();
  await shot('18-claim-approve'); console.log('dialog:', (await text()).slice(0, 900));
  await d.locator('.ant-btn-primary').last().click(); await p.waitForTimeout(4000); console.log('said:', await said());
  console.log('[after]', (await p.locator('.ss-page, main').first().innerText()).replace(/\n+/g, ' | ').slice(200, 700));
};
