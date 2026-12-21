// The administrator confirms the demo contract's terms on Billing setup (fictional terms of a fictional agency).
export default async ({ p, shot, base, said, text }) => {
  await p.goto(`${base}/billing/setup`); await p.waitForTimeout(3000);
  await p.getByText('Payer contracts and rates', { exact: true }).click(); await p.waitForTimeout(1500);
  await p.getByText(/CenCal ECM/).first().click(); await p.waitForTimeout(1200); await p.locator('.ant-tabs-tab').filter({ hasText: /^Terms$/ }).last().click(); await p.waitForTimeout(1500);
  const sw = p.locator('#terms_confirmed'); await sw.scrollIntoViewIfNeeded(); console.log('confirmed before:', await sw.getAttribute('aria-checked'));
  if (process.env.LOOK) { console.log((await p.locator('.ant-tabs-tabpane-active').last().innerText()).replace(/\n+/g, ' | ').slice(-1500)); return; }
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
  await p.locator('#confirmation_reference').fill('ZZTEST: fictional terms of the demonstration agency, confirmed for the demo by Avery Admin on Dec 21, 2026. Not a real contract.');
  await p.waitForTimeout(600); const src = p.locator('#_source'); if (await src.count()) await src.fill('ZZTEST demo terms sheet, page 1 (fictional)');
  await shot('17-terms'); await p.getByRole('button', { name: /^Save/ }).last().click(); await p.waitForTimeout(3500);
  console.log('said:', await said()); if (await p.locator('.ant-modal:visible').count()) console.log('dialog:', (await text()).slice(0, 600));
};
