import { theme as antdTheme, type ThemeConfig } from 'antd';

export const DEFAULT_BRAND = '#0f6e6a';

/** One place for the look. An agency's own colour (Setup > Agency > Branding) replaces the brand colour. */
function mix(hex: string, base: string, weight: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [parse(hex), parse(base)];
  return `#${a.map((v, i) => Math.round(v * weight + b[i]! * (1 - weight)).toString(16).padStart(2, '0')).join('')}`;
}

export function buildTheme(primaryColor: string | undefined, dark: boolean, compact: boolean): ThemeConfig {
  const algorithms = [dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm];
  if (compact) algorithms.push(antdTheme.compactAlgorithm);
  const brand = /^#[0-9a-fA-F]{6}$/.test(primaryColor ?? '') ? primaryColor! : DEFAULT_BRAND;
  const surface = dark ? '#141414' : '#ffffff';
  // Ant Design derives muddy tints from deep brand colours, so the light tints are mixed here instead.
  const tints = {
    colorPrimaryBg: mix(brand, surface, dark ? 0.22 : 0.09),
    colorPrimaryBgHover: mix(brand, surface, dark ? 0.3 : 0.15),
    colorPrimaryBorder: mix(brand, surface, dark ? 0.5 : 0.35),
    colorPrimaryBorderHover: mix(brand, surface, dark ? 0.65 : 0.55),
    colorPrimaryText: dark ? mix(brand, '#ffffff', 0.55) : brand,
    colorPrimaryTextHover: dark ? mix(brand, '#ffffff', 0.45) : mix(brand, '#000000', 0.85),
    colorLink: dark ? mix(brand, '#ffffff', 0.55) : brand,
  };
  return {
    algorithm: algorithms,
    cssVar: { key: 'ss' },
    token: {
      colorPrimary: brand,
      colorInfo: brand,
      ...tints,
      borderRadius: 6,
      fontFamily: "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
      fontSize: 14,
    },
    components: {
      Layout: { headerBg: dark ? '#141414' : '#ffffff', headerHeight: 56, headerPadding: '0 16px', siderBg: dark ? '#141414' : '#ffffff', bodyBg: dark ? '#000000' : '#f4f6f8' },
      Menu: { itemHeight: 36, itemBorderRadius: 6, itemSelectedBg: tints.colorPrimaryBg, itemSelectedColor: tints.colorPrimaryText, subMenuItemBg: 'transparent' },
      Table: { headerBg: dark ? '#1d1d1d' : '#fafbfc', headerSplitColor: 'transparent', cellPaddingBlockMD: 10 },
      Card: { headerFontSize: 15 },
    },
  };
}
