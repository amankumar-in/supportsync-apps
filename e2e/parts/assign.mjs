export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/o/episode/${state.episodeId}?tab=workflow`); await p.waitForTimeout(3500);
  await p.getByRole('link', { name: 'Assign on the case' }).or(p.getByRole('button', { name: 'Assign on the case' })).first().click(); await p.waitForTimeout(2000);
  const form = p.locator('.ant-drawer:visible, .ant-modal:visible').last();
  console.log('form has stage field:', await form.getByLabel('Stage', { exact: true }).count());
  for (const [label, pick] of [['Lead care manager', 'Casey'], ['Backup care manager', 'Riley']]) {
    await form.getByLabel(label, { exact: true }).click(); await p.waitForTimeout(700);
    const options = await p.locator('.ant-select-dropdown:visible .ant-select-item-option').allInnerTexts(); console.log(label, 'offers:', options.join(', ').slice(0, 300));
    await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: pick }).first().click(); await p.waitForTimeout(400);
  }
  await shot('07-assign'); await form.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(3000);
  console.log('said:', await said(), '| address after save:', new URL(p.url()).search);
};
