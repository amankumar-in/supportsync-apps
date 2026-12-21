export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/o/episode/${state.episodeId}?tab=workflow`); await p.waitForTimeout(3500);
  await p.getByRole('button', { name: /Complete$/ }).first().click(); await p.waitForTimeout(1200); await shot('06-exclusion-dialog');
  console.log('dialog:', (await text()).slice(0, 700));
  const dialog = p.locator('.ant-modal:visible').last();
  await dialog.getByText('No', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Complete step' }).click(); await p.waitForTimeout(3000);
  console.log('said:', await said());
};
