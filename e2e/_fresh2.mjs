// Fresh case, part 2: intake accepts the referral on its screen, which opens the case.
import { open, state, save, base } from './_fresh_lib.mjs';
const { b, p, ok, shot, errs } = await open();
await p.goto(`${base}/referrals/${state.referralId}`); await p.waitForTimeout(2000);
await p.getByRole('button', { name: 'Accept and open the case' }).click(); await p.waitForTimeout(1500); await shot('02-accept-dialog');
console.log('dialog:', (await p.locator('.ant-modal-content, .ant-drawer-content, .ant-popover-content').last().innerText().catch(() => '(none)')).replace(/\n+/g, ' | ').slice(0, 900));
if (process.argv.includes('--go')) {
  const dialog = p.locator('.ant-modal-content').last();
  const btn = dialog.getByRole('button', { name: /Accept|Open the case|Confirm/ }).last();
  await btn.click(); await p.waitForTimeout(4000); await shot('02-accepted'); console.log('now at', new URL(p.url()).pathname);
  console.log('message:', (await p.locator('.ant-message, .ant-notification, .ant-alert').allInnerTexts()).join(' | ').slice(0, 400));
  const eps = await ok('POST', '/api/o/episode/query', { pageSize: 5, filters: [{ field: 'member_id', op: 'eq', value: state.memberId }] });
  state.episodeId = eps.records[0]?.id ?? null; save(); console.log('episode', eps.records[0]?.number, eps.records[0]?.stage, 'care manager', eps.records[0]?._labels?.care_manager_id ?? null);
}
console.log('errors', errs.join(' | ') || 'none'); await b.close();
