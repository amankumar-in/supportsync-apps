// Logs a contact from the member's page the way the step sends the person: Activity, Meeting, "Log this meeting".
export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/o/member/${state.memberId}`); await p.waitForTimeout(3500);
  await p.locator('.ss-activity .ant-segmented-item').filter({ hasText: 'Meeting' }).click(); await p.waitForTimeout(500);
  await p.getByRole('button', { name: /Log this meeting/ }).click(); await p.waitForTimeout(2000);
  const d = p.locator('.ant-modal:visible').last(); console.log('dialog:', (await text()).slice(0, 900));
  if (process.env.LOOK) { await shot('08-contact-dialog'); return; }
  await d.getByText(process.env.OUTCOME ?? 'Reached', { exact: true }).first().click(); await p.waitForTimeout(600);
  await d.getByLabel('Where you met').click(); await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: '12 Home' }).click();
  if (await d.getByText('Yes, they agreed').count()) await d.getByText('Yes, they agreed').click();
  await d.getByLabel('Minutes').fill('25'); await d.getByLabel('What happened, in a sentence').fill('Met at home. Explained ECM in Spanish; she wants help with her diabetes visits and housing paperwork.');
  await shot('08-contact-filled'); console.log('before save:', (await text()).slice(0, 1200));
  await d.locator('.ant-modal-footer .ant-btn-primary').click(); await p.waitForTimeout(3500); console.log('said:', await said());
};
