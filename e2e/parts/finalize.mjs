// Finalize a plan form with the scanned signed copy (a fictional stand-in file here).
export default async ({ p, shot, state, base, text, said, OUT }) => {
  await p.goto(`${base}/plan-forms/${state[process.env.FORM ?? 'formId']}`); await p.waitForTimeout(4000);
  await p.getByRole('button', { name: 'Finalize' }).first().click(); await p.waitForTimeout(1500);
  const d = p.locator('.ant-modal:visible').last();
  await d.locator('input[type=file]').setInputFiles(`${OUT}/zztest-signed-copy.pdf`); await p.waitForTimeout(2500);
  for (const c of await d.locator('.ant-checkbox-wrapper:visible').all()) await c.click();
  await shot('15-finalize'); console.log('dialog:', (await text()).slice(0, 900));
  await d.getByRole('button', { name: 'Finalize' }).click(); await p.waitForTimeout(5000); console.log('said:', await said());
  console.log('after:', (await p.locator('.ss-page, main').first().innerText()).replace(/\n+/g, ' | ').slice(0, 700));
};
