import { theme as antdTheme, type ThemeConfig } from 'antd';

/**
 * The Ant Design side of the design standard (docs/engineering.md, "Design standard"). The same colors stand in
 * styles/tokens.css for our own parts. Blue is for things you press, coral for where you are and what is new or prepared by AI,
 * crimson for errors and late work only. An agency's own color (Agency profile, Branding) replaces the blue only.
 */
export const DEFAULT_BRAND = '#2a62d6';
/** Colors offered to an agency: white words can be read on each. */
export const BRAND_CHOICES = [DEFAULT_BRAND, '#0e6f78', '#187a4b', '#5b6b1f', '#9a5b00', '#b0163f', '#7a3e9d', '#33475b'];
export const ACCENT = '#d4472f';

const FONT = "'Hanken Grotesk Variable', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

function mix(hex: string, base: string, weight: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [parse(hex), parse(base)];
  return `#${a.map((v, i) => Math.round(v * weight + b[i]! * (1 - weight)).toString(16).padStart(2, '0')).join('')}`;
}

const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** Neutrals and status colors, the same values as styles/tokens.css. */
const LIGHT = {
  ink: '#14233a', text: '#1f2d42', second: '#4f5d73', third: '#5c6981', faint: '#8592a6', line: '#e8ecf1', control: '#8592a6', edge: '#d3d9e2', hover: '#f6f8fa', sunken: '#f2f4f7', track: '#edf1f6',
  surface: '#ffffff', raised: '#ffffff', coral: '#d4472f', step: '#cc4029', none: '#eef1f5', mask: 'rgba(16, 28, 48, 0.5)',
  good: ['#187a4b', '#e6f4ec', '#b5dcc6'], warn: ['#9a5b00', '#fcefd6', '#ecd09c'], bad: ['#b0163f', '#fce8ed', '#eeb4c4'], badDeep: '#8d1031',
};
const DARK: typeof LIGHT = {
  ink: '#f2f5fa', text: '#e4e9f1', second: '#aab5c6', third: '#94a1b5', faint: '#6b7890', line: '#26313f', control: '#6b7890', edge: '#3a475a', hover: '#18212d', sunken: '#1a2430', track: '#1d2733',
  surface: '#111820', raised: '#1a2430', coral: '#f0785f', step: '#c84d34', none: '#222d3a', mask: 'rgba(4, 8, 14, 0.66)',
  good: ['#5cc48d', '#12301f', '#23563a'], warn: ['#e3ab4d', '#332610', '#5f4619'], bad: ['#ff8fa6', '#3b1622', '#6e2a3d'], badDeep: '#ffadbe',
};

/** The blue and its tints. The default blue has hand-chosen steps; an agency's color gets steps mixed from it. */
function action(chosen: string, dark: boolean, surface: string) {
  if (chosen.toLowerCase() === DEFAULT_BRAND) {
    return dark
      ? { solid: '#3f78e6', hover: '#5b8dee', link: '#86adf5', linkHover: '#a9c5f8', tint: '#17284a', tint2: '#1e3563', edge: '#2a4a86' }
      : { solid: '#2a62d6', hover: '#1f51bb', link: '#2258c9', linkHover: '#1a48a6', tint: '#eef3fd', tint2: '#dfe8fb', edge: '#bfd2f3' };
  }
  // Deep colors vanish on a dark page, so dark mode lifts them until controls meet 3:1. White button text then still meets 4.5:1. A light color that an agency chose before the check on Agency profile is darkened for the same reason.
  let solid = chosen; for (let step = 1; step <= 60 && contrast(solid, '#ffffff') < 4.5; step += 1) solid = mix(chosen, '#000000', 1 - step / 100);
  if (dark) { const from = solid; for (let step = 1; step <= 60 && contrast(solid, surface) < 3; step += 1) solid = mix(from, '#ffffff', 1 - step / 100); }
  return {
    solid, hover: dark ? mix(solid, '#ffffff', 0.86) : mix(solid, '#000000', 0.84), link: dark ? mix(solid, '#ffffff', 0.55) : solid, linkHover: dark ? mix(solid, '#ffffff', 0.45) : mix(solid, '#000000', 0.82),
    tint: mix(solid, surface, dark ? 0.22 : 0.08), tint2: mix(solid, surface, dark ? 0.3 : 0.15), edge: mix(solid, surface, dark ? 0.5 : 0.32),
  };
}

/** `touch` is a tablet or a phone: controls grow to 40 px there (44 px on a phone, in app.css). */
export function buildTheme(primaryColor: string | undefined, dark: boolean, compact: boolean, touch = false): ThemeConfig {
  const algorithms = [dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm];
  if (compact) algorithms.push(antdTheme.compactAlgorithm);
  const t = dark ? DARK : LIGHT;
  const blue = action(/^#[0-9a-fA-F]{6}$/.test(primaryColor ?? '') ? primaryColor! : DEFAULT_BRAND, dark, t.surface);
  const height = touch ? 40 : compact ? 28 : 32;
  const shadow = dark ? '0 0 0 1px rgba(255,255,255,.07), 0 14px 32px rgba(0,0,0,.5)' : '0 0 0 1px rgba(16,32,56,.07), 0 4px 10px rgba(16,32,56,.07), 0 14px 32px rgba(16,32,56,.12)';
  return {
    algorithm: algorithms,
    cssVar: { key: 'ss' },
    token: {
      colorPrimary: blue.solid, colorPrimaryHover: blue.hover, colorPrimaryActive: blue.hover, colorPrimaryBg: blue.tint, colorPrimaryBgHover: blue.tint2, colorPrimaryBorder: blue.edge, colorPrimaryBorderHover: blue.solid,
      colorPrimaryText: blue.link, colorPrimaryTextHover: blue.linkHover, colorPrimaryTextActive: blue.linkHover, colorLink: blue.link, colorLinkHover: blue.linkHover, colorLinkActive: blue.linkHover,
      // The library's preset names, in our own steps, for colored tags and options an agency picks.
      blue: '#2a62d6', geekblue: '#4356a8', cyan: '#0f8d7e', green: '#187a4b', lime: '#6b8430', gold: '#a9761a', orange: '#c06a1c', volcano: '#d4472f', red: '#b0163f', magenta: '#9a4a78', purple: '#7a5a9e',
      colorInfo: blue.solid, colorInfoBg: blue.tint, colorInfoBorder: blue.edge, colorInfoText: blue.link,
      colorSuccess: t.good[0], colorSuccessBg: t.good[1], colorSuccessBorder: t.good[2], colorSuccessText: t.good[0],
      colorWarning: t.warn[0], colorWarningBg: t.warn[1], colorWarningBorder: t.warn[2], colorWarningText: t.warn[0],
      colorError: t.bad[0], colorErrorBg: t.bad[1], colorErrorBorder: t.bad[2], colorErrorText: t.bad[0], colorErrorHover: t.badDeep, colorErrorActive: t.badDeep, colorErrorBorderHover: t.badDeep,
      colorText: t.text, colorTextHeading: t.ink, colorTextSecondary: t.second, colorTextTertiary: t.third, colorTextDescription: t.third, colorTextPlaceholder: t.third, colorTextQuaternary: t.third, colorTextDisabled: t.faint, colorTextLabel: t.second, colorIcon: t.second, colorIconHover: t.ink,
      // Control edges meet the 3:1 contrast minimum against their surface.
      colorBorder: t.control, colorBorderSecondary: t.line, colorSplit: t.line,
      colorBgBase: t.surface, colorBgLayout: t.surface, colorBgContainer: t.surface, colorBgElevated: t.raised, colorBgMask: t.mask, colorBgContainerDisabled: t.hover,
      colorFillQuaternary: t.hover, colorFillTertiary: t.sunken, colorFillSecondary: dark ? '#26313f' : '#e8edf5', colorFill: dark ? '#33404f' : '#d9e0ea', colorFillAlter: t.hover, controlItemBgHover: t.hover, controlItemBgActive: blue.tint, controlItemBgActiveHover: blue.tint2,
      borderRadius: 8, borderRadiusSM: 6, borderRadiusXS: 4, borderRadiusLG: 12,
      fontFamily: FONT, fontSize: 14, fontSizeSM: 13, fontSizeLG: 16, fontSizeHeading1: 26, fontSizeHeading2: 26, fontSizeHeading3: 26, fontSizeHeading4: 16, fontSizeHeading5: 14, lineHeightHeading3: 34 / 26, fontWeightStrong: 600,
      controlHeight: height, controlHeightSM: height - 6, controlHeightLG: height + 6, lineWidthFocus: 2,
      boxShadow: shadow, boxShadowSecondary: shadow, boxShadowTertiary: dark ? 'none' : '0 1px 2px rgba(16,32,56,.05)',
      motion: !window.matchMedia('(prefers-reduced-motion: reduce)').matches, motionDurationMid: '0.15s', motionDurationSlow: '0.2s',
    },
    components: {
      Layout: { headerBg: t.surface, headerHeight: 56, headerPadding: 0, siderBg: 'transparent', bodyBg: t.surface },
      Button: { fontWeight: 600, primaryShadow: 'none', dangerShadow: 'none', defaultShadow: dark ? 'none' : '0 1px 2px rgba(16,32,56,.07)', defaultBorderColor: t.edge, defaultHoverBorderColor: t.control, defaultHoverColor: t.text, defaultHoverBg: t.hover, defaultActiveBorderColor: t.control, defaultActiveColor: t.text, textHoverBg: t.sunken, paddingInline: 14,
        // White words on the lighter blue of a dark page are too faint (3.2:1): under the mouse a solid button gets darker, not lighter.
        ...(dark ? { colorPrimaryHover: mix(blue.solid, '#000000', 0.82), colorPrimaryActive: mix(blue.solid, '#000000', 0.76) } : {}) },
      Table: { headerBg: t.surface, headerColor: t.third, headerSplitColor: 'transparent', headerBorderRadius: 0, headerSortActiveBg: t.surface, headerSortHoverBg: t.hover, bodySortBg: 'transparent', cellPaddingBlock: 12, cellPaddingInline: 12, cellPaddingBlockMD: 12, cellPaddingInlineMD: 12, cellPaddingBlockSM: 7, cellPaddingInlineSM: 12, cellFontSize: 14, cellFontSizeMD: 14, cellFontSizeSM: 14, rowHoverBg: t.hover, rowSelectedBg: blue.tint, rowSelectedHoverBg: blue.tint2, borderColor: t.line, footerBg: t.surface },
      Tabs: { horizontalItemPadding: '10px 0', horizontalItemGutter: 24, titleFontSize: 14, itemColor: t.second, itemSelectedColor: t.ink, itemHoverColor: t.ink, itemActiveColor: t.ink, inkBarColor: t.coral, lineWidthBold: 2 },
      Card: { headerFontSize: 16, headerHeight: 44, headerPadding: 16, bodyPadding: 16, extraColor: t.second },
      Menu: { itemHeight: height, itemBorderRadius: 8, itemMarginInline: 0, itemSelectedBg: dark ? '#212d3c' : '#e8edf5', itemSelectedColor: t.ink, itemHoverBg: t.sunken, itemColor: t.second, itemBg: 'transparent', subMenuItemBg: 'transparent' },
      Input: { activeShadow: `0 0 0 3px ${blue.tint2}`, hoverBorderColor: t.second },
      InputNumber: { hoverBorderColor: t.second, activeShadow: `0 0 0 3px ${blue.tint2}` },
      Select: { hoverBorderColor: t.second, activeOutlineColor: blue.tint2, optionSelectedBg: blue.tint, optionActiveBg: t.hover, optionSelectedFontWeight: 600 },
      DatePicker: { hoverBorderColor: t.second, activeShadow: `0 0 0 3px ${blue.tint2}` },
      Modal: { titleFontSize: 20 },
      Segmented: { trackBg: t.track, itemColor: t.second, itemSelectedBg: dark ? '#33404f' : '#ffffff', itemSelectedColor: t.ink },
      Tag: { defaultBg: t.none, defaultColor: t.second },
      Alert: { defaultPadding: '10px 14px', withDescriptionPadding: '14px' },
      Steps: { colorPrimary: t.step },
      Progress: { remainingColor: t.line, defaultColor: blue.solid },
      Pagination: { itemActiveColor: t.ink, itemActiveColorHover: t.ink, itemActiveBg: 'transparent' },
      Rate: { starBg: t.control, starColor: blue.solid },
      Badge: { dotSize: 8, colorError: t.step },
      Form: { labelColor: t.text, labelFontSize: 14, verticalLabelPadding: '0 0 4px' },
      Descriptions: { labelColor: t.third },
      Statistic: { titleFontSize: 13, contentFontSize: 20 },
      Breadcrumb: { linkColor: t.third, separatorColor: t.faint },
      Drawer: { footerPaddingBlock: 12 },
      Tooltip: { colorBgSpotlight: dark ? '#33404f' : '#1c2a3d' },
      Avatar: { colorTextPlaceholder: dark ? '#2a3646' : '#dfe6f0', colorTextLightSolid: dark ? '#d3dbe8' : '#2b3b54' },
    },
  };
}
