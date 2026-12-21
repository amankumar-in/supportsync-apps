// Opens a path (PATH_, with {member} {episode}) and performs CLICKS; prints the screen text. A general explorer for the walk.
export default async ({ p, shot, state, save, base, text, said }) => {
  const path = process.env.PATH_.replace('{member}', state.memberId).replace('{episode}', state.episodeId).replace('{note}', state.noteId ?? '').replace(/\{(\w+)\}/g, (_, k) => state[k] ?? '');
  await p.goto(base + path); await p.waitForTimeout(4000);
  const scope = () => (process.env.SCOPE ? p.locator(process.env.SCOPE).last() : p.locator('.ant-modal:visible, .ant-drawer:visible').last());
  const body = async () => ((await p.locator('.ant-modal:visible, .ant-drawer:visible').count()) ? await text() : (await p.locator(process.env.MAIN ?? '.ant-tabs-tabpane-active, .ss-page, main').last().innerText()).replace(/\n+/g, ' | '));
  let n = 0; const chars = Number(process.env.CHARS ?? 1500);
  console.log('[start]', (await body()).slice(Number(process.env.FROM ?? 0), Number(process.env.FROM ?? 0) + chars));
  for (const raw of (process.env.CLICKS ?? '').split(';;').filter(Boolean)) {
    const [kind, ...rest] = raw.split(':'); const arg = rest.join(':'); n += 1;
    const inDialog = (await p.locator('.ant-modal:visible, .ant-drawer:visible').count()) > 0; const root = inDialog ? scope() : p;
    if (kind === 'btn') await root.getByRole('button', { name: new RegExp(arg) }).first().click();
    else if (kind === 'link') await root.getByRole('link', { name: new RegExp(arg) }).first().click();
    else if (kind === 'text') await root.getByText(arg, { exact: true }).first().click();
    else if (kind === 'has') await root.getByText(new RegExp(arg)).first().click();
    else if (kind === 'fill') { const [l, v] = arg.split('='); await root.getByLabel(new RegExp(l)).first().fill(v); }
    else if (kind === 'pick') { const [l, v] = arg.split('='); await root.getByLabel(new RegExp(l)).first().click(); await p.waitForTimeout(300); await p.keyboard.type(v); await p.waitForTimeout(600); await p.keyboard.press('Enter'); }
    else if (kind === 'css') await p.locator(arg).first().click();
    else if (kind === 'type') await p.keyboard.type(arg);
    else if (kind === 'key') await p.keyboard.press(arg);
    else if (kind === 'ok') await scope().locator('.ant-btn-primary').last().click();
    else if (kind === 'wait') await p.waitForTimeout(Number(arg));
    else if (kind === 'keep') { const m = new URL(p.url()).pathname.match(/([0-9a-f-]{36})(?!.*[0-9a-f-]{36})/); if (m) { state[arg] = m[1]; save(); } }
    await p.waitForTimeout(1800); console.log(`[${n} ${raw.slice(0, 30)}] at ${new URL(p.url()).pathname.replace(/[0-9a-f-]{36}/g, 'ID')}:`, (await body()).slice(0, chars), '| said:', await said());
  }
  await shot(process.env.SHOT ?? 'look');
};
