import { theme as antdTheme, type ThemeConfig } from 'antd';

/**
 * SupportSync visual system. One place for the look.
 * Institutional blue is the action color, deep navy is the frame (side menu, sign-in panel).
 * An agency's own color (Setup > Agency > Branding) replaces the action color only; the frame stays navy.
 */
export const DEFAULT_BRAND = '#1f4e8c';
/** The second color from the logo. Used sparingly: brand moments and the calendar's current-time line, never for errors. */
export const ACCENT = '#d4472f';

/** The frame colors. Same in light and dark mode, so they are fixed values, also exposed to CSS in app.css. */
export const NAVY = '#0b1f3a';
export const NAVY_DEEP = '#081729';
export const NAVY_DARK = '#070e19';

const SANS = "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

function mix(hex: string, base: string, weight: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [parse(hex), parse(base)];
  return `#${a.map((v, i) => Math.round(v * weight + b[i]! * (1 - weight)).toString(16).padStart(2, '0')).join('')}`;
}

export function buildTheme(primaryColor: string | undefined, dark: boolean, compact: boolean): ThemeConfig {
  const algorithms = [dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm];
  if (compact) algorithms.push(antdTheme.compactAlgorithm);
  const chosen = /^#[0-9a-fA-F]{6}$/.test(primaryColor ?? '') ? primaryColor! : DEFAULT_BRAND;
  // Deep brand colors vanish on a near-black page, so dark mode lifts the brand until controls meet 3:1 and white button text still meets 4.5:1.
  const brand = dark ? mix(chosen, '#ffffff', 0.86) : chosen;
  const surface = dark ? '#121821' : '#ffffff';
  // Ant Design derives muddy tints from deep brand colors, so the light tints are mixed here instead.
  const tints = {
    colorPrimaryBg: brand === DEFAULT_BRAND ? '#eef3f9' : mix(brand, surface, dark ? 0.22 : 0.08),
    colorPrimaryBgHover: mix(brand, surface, dark ? 0.3 : 0.14),
    colorPrimaryBorder: mix(brand, surface, dark ? 0.5 : 0.32),
    colorPrimaryBorderHover: mix(brand, surface, dark ? 0.65 : 0.5),
    colorPrimaryText: dark ? mix(brand, '#ffffff', 0.55) : brand,
    colorPrimaryTextHover: dark ? mix(brand, '#ffffff', 0.45) : mix(brand, '#000000', 0.82),
    colorLink: dark ? mix(brand, '#ffffff', 0.55) : brand,
    colorLinkHover: dark ? mix(brand, '#ffffff', 0.45) : mix(brand, '#000000', 0.82),
  };
  // Selected item in the navy menu: the brand color, lifted so it reads on navy.
  // In dark mode the frame sits darker than the content, so the page does not read inverted.
  const frame = dark ? NAVY_DARK : NAVY;
  const navSelected = mix(brand, frame, 0.72);
  return {
    algorithm: algorithms,
    cssVar: { key: 'ss' },
    token: {
      colorPrimary: brand,
      ...tints,
      // Preset hues, muted so charts and colored tags read as one calm, institutional palette rather than library defaults.
      blue: '#2b5c9a',
      cyan: '#2a8383',
      gold: '#b8861f',
      purple: '#6a5a96',
      green: '#3c7d52',
      volcano: '#c4553b',
      geekblue: '#3e5294',
      magenta: '#9a4a78',
      lime: '#76903a',
      orange: '#c47426',
      colorInfo: dark ? '#4a8fd6' : '#1f5fa8',
      colorSuccess: dark ? '#3fa66b' : '#1f7a4a',
      colorWarning: dark ? '#d39a2c' : '#b26b00',
      colorError: dark ? '#e0605a' : '#b42318',
      colorText: dark ? 'rgba(255,255,255,0.88)' : '#16202e',
      colorTextSecondary: dark ? 'rgba(255,255,255,0.64)' : '#4a5566',
      colorTextTertiary: dark ? 'rgba(255,255,255,0.56)' : '#5f6977',
      colorTextPlaceholder: dark ? 'rgba(255,255,255,0.5)' : '#6b7585',
      colorTextQuaternary: dark ? 'rgba(255,255,255,0.4)' : '#8a93a0',
      // Control edges meet the 3:1 contrast minimum against their surface.
      colorBorder: dark ? '#66728a' : '#868f9c',
      colorBorderSecondary: dark ? '#232c38' : '#e6e9ee',
      colorBgLayout: dark ? '#0e131b' : '#f5f6f8',
      colorBgContainer: surface,
      colorBgElevated: dark ? '#1a212c' : '#ffffff',
      colorFillQuaternary: dark ? 'rgba(255,255,255,0.04)' : '#f6f7f9',
      borderRadius: 6,
      borderRadiusSM: 4,
      borderRadiusLG: 8,
      fontFamily: SANS,
      fontSize: 14,
      fontSizeHeading1: 30,
      fontSizeHeading2: 24,
      fontSizeHeading3: 20,
      fontSizeHeading4: 16,
      fontSizeHeading5: 14,
      fontWeightStrong: 600,
      controlHeight: 34,
      lineWidthFocus: 2,
      boxShadow: '0 6px 24px rgba(11,31,58,0.10), 0 2px 6px rgba(11,31,58,0.06)',
      boxShadowSecondary: '0 6px 24px rgba(11,31,58,0.10), 0 2px 6px rgba(11,31,58,0.06)',
      boxShadowTertiary: '0 1px 2px rgba(11,31,58,0.06)',
      motionDurationMid: '0.15s',
      motionDurationSlow: '0.2s',
    },
    components: {
      Layout: { headerBg: surface, headerHeight: 56, headerPadding: '0 16px', siderBg: frame, bodyBg: dark ? '#0e131b' : '#f5f6f8', triggerBg: NAVY_DEEP },
      Menu: {
        itemHeight: 34,
        itemBorderRadius: 6,
        itemMarginInline: 8,
        iconSize: 15,
        itemSelectedBg: tints.colorPrimaryBg,
        itemSelectedColor: tints.colorPrimaryText,
        subMenuItemBg: 'transparent',
        darkItemBg: frame,
        darkSubMenuItemBg: frame,
        darkPopupBg: frame,
        darkItemColor: 'rgba(255,255,255,0.72)',
        darkItemHoverColor: '#ffffff',
        darkItemHoverBg: 'rgba(255,255,255,0.06)',
        darkItemSelectedBg: navSelected,
        darkItemSelectedColor: '#ffffff',
        darkGroupTitleColor: 'rgba(255,255,255,0.62)',
      },
      Table: { headerBg: surface, headerColor: dark ? 'rgba(255,255,255,0.64)' : '#4a5566', headerSplitColor: 'transparent', headerSortActiveBg: surface, headerSortHoverBg: dark ? '#18202b' : '#f6f8fa', cellPaddingBlockMD: 9, cellPaddingBlock: 11, cellFontSizeMD: 13, rowHoverBg: dark ? '#18202b' : '#f6f8fa', rowSelectedBg: tints.colorPrimaryBg, rowSelectedHoverBg: tints.colorPrimaryBgHover, borderColor: dark ? '#232c38' : '#eceef2', footerBg: surface },
      Card: { headerFontSize: 14, headerHeight: 46, headerPadding: 16, bodyPadding: 16, extraColor: dark ? 'rgba(255,255,255,0.64)' : '#4a5566' },
      Button: { primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none', fontWeight: 500 },
      Tabs: { horizontalItemPadding: '10px 0', titleFontSize: 14, itemSelectedColor: tints.colorPrimaryText, itemHoverColor: tints.colorPrimaryText, itemActiveColor: tints.colorPrimaryText, inkBarColor: dark ? tints.colorPrimaryText : brand, lineWidthBold: 3 },
      Pagination: { itemActiveColor: tints.colorPrimaryText, itemActiveColorHover: tints.colorPrimaryText, itemActiveBg: tints.colorPrimaryBg },
      Tag: { defaultBg: dark ? '#1a212c' : '#f0f2f5', defaultColor: dark ? 'rgba(255,255,255,0.8)' : '#2d3848' },
      Badge: { dotSize: 7 },
      Empty: { colorTextDescription: dark ? 'rgba(255,255,255,0.56)' : '#5f6977' },
      Statistic: { titleFontSize: 12, contentFontSize: 28 },
      Breadcrumb: { linkColor: dark ? 'rgba(255,255,255,0.56)' : '#5f6977', separatorColor: dark ? 'rgba(255,255,255,0.4)' : '#8a93a0' },
      Input: { activeShadow: `0 0 0 3px ${mix(brand, surface, 0.16)}` },
      Select: { activeOutlineColor: mix(brand, surface, 0.16) },
      Segmented: { itemSelectedBg: surface, trackBg: dark ? '#161d27' : '#eef0f3' },
      Drawer: { footerPaddingBlock: 12 },
    },
  };
}
