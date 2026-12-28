/** The `--ss-…` values of styles/design.css as the four looks see them (design-values.vite.ts). */
declare module 'virtual:design-values' {
  const design: Record<'plain' | 'soft', Record<'light' | 'dark', Record<string, string>>>;
  export default design;
}
