// The member signs in person on the staff device, from the request's own page.
export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/documents/signing/${state.signRequestId}`); await p.waitForTimeout(3000);
  await p.getByRole('button', { name: 'Sign in person on this device' }).click(); await p.waitForTimeout(2500);
  let n = 0; const show = async (name) => { n += 1; await shot(`11-sign-${n}-${name}`); console.log(`[${name}] at ${new URL(p.url()).pathname.replace(/[A-Za-z0-9_-]{20,}/, 'TOKEN')}:`, (await p.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 1100)); };
  await show('start');
  for (const raw of (process.env.CLICKS ?? '').split(';').filter(Boolean)) {
    const optional = raw.startsWith('?'); const step = optional ? raw.slice(1) : raw;
    if (optional && !(await p.getByText(step.replace(/^(check|type):/, ''), { exact: false }).first().isVisible().catch(() => false))) continue;
    if (step.startsWith('type:')) { await p.locator('input[type=text]:visible, textarea:visible').last().fill(step.slice(5)); }
    else if (step.startsWith('check:')) { await p.locator('.ant-checkbox-wrapper:visible').filter({ hasText: step.slice(6) }).first().click(); }
    else await p.getByRole('button', { name: step }).or(p.getByRole('link', { name: step })).or(p.getByText(step, { exact: true })).first().click();
    await p.waitForTimeout(2500); await show(step.slice(0, 20).replace(/\W+/g, '-'));
  }
};
