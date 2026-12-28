/** Opens the Help panel at one topic, from anywhere on the page. The panel itself belongs to the frame (Help.tsx) and listens here. */
const listeners = new Set<(article: string) => void>();
export const openHelp = (article: string) => { for (const l of listeners) l(article); };
export const onOpenHelp = (listener: (article: string) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
