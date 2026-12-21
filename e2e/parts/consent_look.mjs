export default async ({ p, shot, state, base, text }) => {
  await p.goto(`${base}/o/member/${state.memberId}?group=documents&tab=chart-consents`); await p.waitForTimeout(3500); await shot('09-consents-tab');
  console.log('tab:', (await p.locator('.ant-tabs-tabpane-active').last().innerText()).replace(/\n+/g, ' | ').slice(0, 900));
  await p.getByRole('button', { name: /Record a consent|Record consent|New consent|Add consent/ }).first().click(); await p.waitForTimeout(1500); await shot('09-consent-wizard-1');
  console.log('wizard:', (await text()).slice(0, 1500));
};
