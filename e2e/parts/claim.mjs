// The claim for the new member's first service: find it, open it, and follow CLICKS.
export default async ({ p, ok, shot, state, save, base, text, said }) => {
  if (!state.claimId) { const r = await ok('POST', '/api/o/claim/query', { pageSize: 5, filters: [{ field: 'member_id', op: 'eq', value: state.memberId }] }); state.claimId = r.records[0]?.id; save(); console.log('claim', r.records[0]?.number, r.records[0]?.status); }
  await p.goto(`${base}/billing/claims/${state.claimId}`); await p.waitForTimeout(4000);
  const body = async () => ((await p.locator('.ant-modal:visible, .ant-drawer:visible').count()) ? await text() : (await p.locator('.ss-page, main').first().innerText()).replace(/\n+/g, ' | '));
  console.log('[claim]', (await body()).slice(0, Number(process.env.CHARS ?? 2200)));
  let n = 0;
  for (const raw of (process.env.CLICKS ?? '').split(';;').filter(Boolean)) {
    const [kind, ...rest] = raw.split(':'); const arg = rest.join(':'); n += 1; const dlg = p.locator('.ant-modal:visible, .ant-drawer:visible').last(); const root = (await dlg.count()) ? dlg : p;
    if (kind === 'btn') await root.locator('button:visible').filter({ hasText: new RegExp(arg) }).first().click();
    else if (kind === 'ok') await dlg.locator('.ant-btn-primary').last().click();
    else if (kind === 'check') for (const c of await root.locator('.ant-checkbox-wrapper:visible').all()) await c.click();
    else if (kind === 'type') { await root.locator('textarea:visible, input[type=text]:visible').last().fill(arg); }
    else if (kind === 'text') await root.getByText(arg, { exact: true }).first().click();
    await p.waitForTimeout(2500); console.log(`[${n} ${raw.slice(0, 28)}]`, (await body()).slice(0, 1300), '| said:', await said());
  }
  await shot(process.env.SHOT ?? '18-claim');
};
