import { useEffect } from 'react';

/** A row of tabs shows whole tabs only: one that does not fit is not shown cut, it stands under "…" (where the tabs part lists it already). */
export function useWholeTabs(selector: string) {
  useEffect(() => {
    const wrap = document.querySelector(`${selector} .ant-tabs-nav-wrap`);
    if (!wrap) return undefined;
    const look = () => {
      const box = wrap.getBoundingClientRect();
      for (const tab of wrap.querySelectorAll('.ant-tabs-tab')) {
        const at = tab.getBoundingClientRect(); const cut = at.right > box.right + 1 || at.left < box.left - 1;
        if (tab.classList.contains('is-cut') !== cut) tab.classList.toggle('is-cut', cut);
      }
    };
    look();
    const size = new ResizeObserver(look); size.observe(wrap);
    const change = new MutationObserver(look); change.observe(wrap, { subtree: true, attributes: true, childList: true, attributeFilter: ['class', 'style'] });
    return () => { size.disconnect(); change.disconnect(); };
  }, [selector]);
}
