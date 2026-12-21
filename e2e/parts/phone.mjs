// The new case's screens at phone width: does anything run off the side, and can the main action be reached?
export default async ({ p, shot, state, base }) => {
  const pages = [['home', '/'], ['member', `/o/member/${state.memberId}`], ['case-workflow', `/o/episode/${state.episodeId}?tab=workflow`], ['case-appointments', `/o/episode/${state.episodeId}?tab=appointments`], ['note', `/notes/${state.noteId}`],
    ['consents', `/o/member/${state.memberId}?group=documents&tab=chart-consents`], ['care-plan', `/o/member/${state.memberId}?group=care&tab=chart-care-plan`], ['plan-form', `/plan-forms/${state.formId}`], ['claim', `/billing/claims/${state.claimId}`],
    ['charges', '/billing/charges?show=held'], ['calendar', '/calendar'], ['referral', `/referrals/${state.referralId}`], ['review-queue', '/supervision'], ['return-file', '/exchange'], ['billing-setup', '/billing/setup'], ['tasks', '/tasks']];
  for (const [name, path] of pages) {
    await p.goto(base + path); await p.waitForTimeout(3500);
    const m = await p.evaluate(() => { const w = window.innerWidth; const wide = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > w + 2 && !el.closest('.ant-table-content, .ant-table-body, .ant-tabs-nav, [class*=scroll], pre, .pf-pages, .pf-page, .cal-grid, .ant-steps, .ant-segmented') ; }).slice(0, 4).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')}:${Math.round(el.getBoundingClientRect().right)}`); return { page: document.documentElement.scrollWidth, w, wide }; });
    console.log(`${name.padEnd(18)} page ${m.page} of ${m.w}${m.page > m.w + 2 ? '  <-- SCROLLS SIDEWAYS' : ''}${m.wide.length ? ' | runs off: ' + m.wide.join(', ') : ''}`);
    await shot(`phone-${name}`);
  }
};
