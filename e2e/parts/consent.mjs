// The consent wizard, from the step's link: the three AB 133 answers, the member's choices, then "Send for signature".
export default async ({ p, shot, state, save, base, text, said }) => {
  await p.goto(`${base}/o/member/${state.memberId}?group=documents&tab=chart-consents`); await p.waitForTimeout(3500);
  await p.getByRole('button', { name: /Record the form/ }).click(); await p.waitForTimeout(1500);
  const d = p.locator('.ant-modal:visible, .ant-drawer:visible').last();
  const stop = Number(process.env.UNTIL ?? 99); let n = 0;
  const show = async (name) => { n += 1; await shot(`10-consent-${n}-${name}`); console.log(`[${name}]`, (await text()).slice(0, Number(process.env.CHARS ?? 1400))); };
  await show('start'); if (stop <= 1) return;
  // Step 1: the three questions that pick the form. This member is in a managed care plan, gets no county behavioral health services, and is not pre-release.
  const item = (t) => d.locator('.ant-form-item').filter({ hasText: t }).last();
  await item('managed care plan?').getByText('Yes', { exact: true }).click(); await item('behavioral health services').getByText('No', { exact: true }).click(); await item('pre-release').getByText('No', { exact: true }).click(); await p.waitForTimeout(500);
  await show('criteria'); if (stop <= 2) return;
  const next = async () => { await d.getByRole('button', { name: 'Next' }).click(); await p.waitForTimeout(900); };
  await next(); await show('explain'); if (stop <= 3) return;
  await d.locator('.ant-checkbox-wrapper').first().click(); await next(); await show('choices'); if (stop <= 4) return;
  // Step 3: her answers, exactly as she gave them. No to substance use information (does not apply), Yes to housing, phone calls only.
  await d.locator('fieldset').filter({ hasText: 'Part 2' }).getByText('No / Does not apply to me', { exact: true }).click(); await d.locator('fieldset').filter({ hasText: 'Housing information' }).getByText('Yes', { exact: true }).click();
  await item('contact the member by text').getByText('Phone call only', { exact: true }).click(); await p.waitForTimeout(400);
  const phone = d.getByLabel(/phone/i).last(); if (await phone.count() && !(await phone.inputValue().catch(() => ''))) await phone.fill('8055550211');
  await show('choices-filled'); await next(); await show('signature'); if (stop <= 5) return;
  await d.locator('.ant-checkbox-wrapper').filter({ hasText: /^Member$/ }).click();
  await d.getByLabel('Name of the person who signed').fill('Marisol Quintero');
  await d.getByLabel('Staff member who determined who signs').click(); await p.waitForTimeout(600);
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'Casey' }).first().click();
  await d.getByText('Electronic signature', { exact: true }).click(); await p.waitForTimeout(600); await show('signature-electronic'); if (stop <= 6) return;
  await d.getByRole('button', { name: 'Send for signature' }).click(); await p.waitForTimeout(5000);
  console.log('said:', await said(), '| now at', new URL(p.url()).pathname.replace(/[0-9a-f-]{36}/, 'ID'));
  const m = new URL(p.url()).pathname.match(/signing\/([0-9a-f-]{36})/); if (m) { state.signRequestId = m[1]; save(); }
  await shot('10-consent-sent'); console.log('request page:', (await p.locator('.ss-page, main').first().innerText()).replace(/\n+/g, ' | ').slice(0, 1200));
};
