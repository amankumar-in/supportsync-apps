import { theme as antdTheme, type ThemeConfig } from 'antd';

/**
 * The Ant Design side of the design standard (docs/engineering.md, "Design standard"). The same colors stand in
 * styles/tokens.css for our own parts. The one solid button is ink; a link is blue; coral is for where you are, what comes next and what
 * AI prepared; crimson for errors only, amber for late work. An agency's own color (Agency profile, Branding) replaces the ink of the buttons only.
 */
export const DEFAULT_BRAND = '#1f2c44';
/** Colors offered to an agency: white words can be read on each. */
export const BRAND_CHOICES = [DEFAULT_BRAND, '#0e6f78', '#187a4b', '#5b6b1f', '#9a5b00', '#b0163f', '#7a3e9d', '#33475b'];
export const ACCENT = '#d4472f';

const FONT = "'Hanken Grotesk Variable', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/**
 * The finish of the whole app, one setting. `plain` is the look of today. `soft` follows Linear: one soft gray scale without a blue cast, no hairlines,
 * bars and tabs that float as white pills, round buttons, and a person's initials in calm colors. It changes no layout: every part stays where it is.
 * Its values are the last block of styles/tokens.css, its rules for the shared parts are styles/finish.css, and both apply only while the page says
 * `data-finish="soft"` (set in main.tsx from this constant). Build with VITE_FINISH=soft to see it; taking it away again is deleting those two blocks and this one.
 */
export type Finish = 'plain' | 'soft';
export const FINISH: Finish = import.meta.env?.VITE_FINISH === 'soft' ? 'soft' : 'plain';
const SOFT_FONT = "'Inter Variable', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

function mix(hex: string, base: string, weight: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [parse(hex), parse(base)];
  return `#${a.map((v, i) => Math.round(v * weight + b[i]! * (1 - weight)).toString(16).padStart(2, '0')).join('')}`;
}

const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** Neutrals and status colors, the same values as styles/tokens.css. */
const LIGHT = {
  ink: '#18212f', text: '#222b39', second: '#566070', third: '#626c7c', faint: '#8d95a1', line: '#e6e8ec', control: '#8d949f', edge: '#cdd2da', hover: '#f6f7f9', sunken: '#f5f6f8', track: '#eceef1',
  canvas: '#f4f5f7', surface: '#ffffff', raised: '#ffffff', coral: '#d4472f', step: '#cc4029', none: '#eef0f3', mask: 'rgba(24, 28, 36, 0.45)',
  good: ['#187a4b', '#e6f4ec', '#b5dcc6'], warn: ['#9a5b00', '#fcefd6', '#ecd09c'], bad: ['#b0163f', '#fce8ed', '#eeb4c4'], badDeep: '#8d1031',
};
const DARK: typeof LIGHT = {
  ink: '#f1f2f4', text: '#e3e5e9', second: '#b0b6c0', third: '#9aa1ad', faint: '#6f7682', line: '#2b2f36', control: '#727a87', edge: '#434a55', hover: '#21252b', sunken: '#16181c', track: '#22262c',
  canvas: '#121417', surface: '#1b1e23', raised: '#23272d', coral: '#f0785f', step: '#c84d34', none: '#2a2e35', mask: 'rgba(4, 6, 10, 0.66)',
  good: ['#5cc48d', '#12301f', '#23563a'], warn: ['#e3ab4d', '#332610', '#5f4619'], bad: ['#ff8fa6', '#3b1622', '#6e2a3d'], badDeep: '#ffadbe',
};

/** The soft finish: the same roles in a neutral gray. Every gray for words meets 4.5:1 on its ground. */
const SOFT_LIGHT: typeof LIGHT = {
  ...LIGHT, ink: '#232325', text: '#28282a', second: '#5f5f64', third: '#636368', faint: '#8e8e94', line: '#ededef', control: '#8e8e94', edge: '#d6d6da', hover: '#f5f5f6', sunken: '#f3f3f4', track: '#ededef',
  canvas: '#f4f4f5', none: '#f0f0f1', mask: 'rgba(20, 20, 22, 0.42)',
};
const SOFT_DARK: typeof LIGHT = {
  ...DARK, ink: '#f2f2f4', text: '#ececef', second: '#b4b4bb', third: '#a0a0a8', faint: '#74747c', line: '#26262a', control: '#77777f', edge: '#3a3a40', hover: '#1f1f23', sunken: '#202024', track: '#26262b',
  canvas: '#0e0e10', surface: '#17171a', raised: '#202024', coral: '#f0745a', none: '#26262b',
};

/** The blue and its tints. The default blue has hand-chosen steps; an agency's color gets steps mixed from it. */
function action(chosen: string, dark: boolean, surface: string) {
  if (chosen.toLowerCase() === DEFAULT_BRAND && FINISH === 'soft') {
    return dark
      ? { solid: '#6b6b74', hover: '#7b7b85', link: '#8fb3f5', linkHover: '#b3cbf8', tint: '#26262b', tint2: '#2e2e34', edge: '#45454d' }
      : { solid: '#232325', hover: '#3a3a3d', link: '#3c66c4', linkHover: '#2f529f', tint: '#f1f1f2', tint2: '#e8e8ea', edge: '#cfcfd3' };
  }
  if (chosen.toLowerCase() === DEFAULT_BRAND) {
    return dark
      ? { solid: '#4d6aa6', hover: '#5f7cb8', link: '#9dbdf8', linkHover: '#bdd3fb', tint: '#232a38', tint2: '#2b3446', edge: '#3d4a66' }
      : { solid: '#1f2c44', hover: '#2e3d5a', link: '#2258c9', linkHover: '#1a48a6', tint: '#f0efec', tint2: '#e6e4df', edge: '#c9c6bf' };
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
  const soft = FINISH === 'soft';
  const t = soft ? (dark ? SOFT_DARK : SOFT_LIGHT) : dark ? DARK : LIGHT;
  const blue = action(/^#[0-9a-fA-F]{6}$/.test(primaryColor ?? '') ? primaryColor! : DEFAULT_BRAND, dark, t.surface);
  const height = touch ? 40 : compact ? 28 : 32;
  const shadow = soft ? (dark ? '0 0 0 1px rgba(255,255,255,.08), 0 12px 32px rgba(0,0,0,.55)' : '0 0 0 .5px rgba(0,0,0,.06), 0 6px 22px rgba(0,0,0,.09)')
    : dark ? '0 0 0 1px rgba(255,255,255,.07), 0 14px 32px rgba(0,0,0,.5)' : '0 0 0 1px rgba(24,33,47,.06), 0 4px 10px rgba(24,33,47,.06), 0 14px 32px rgba(24,33,47,.1)';
  // Fills under a control, a chosen menu line and a tooltip: the blue-gray steps of today, or the neutral ones of the soft finish.
  const fill = soft ? (dark ? { second: '#2a2a2f', full: '#36363c', chosen: '#2a2a2f', tip: '#36363c', face: '#2a2a2f', faceText: '#d8d8dd' } : { second: '#e9e9eb', full: '#dcdcdf', chosen: '#ebebed', tip: '#232325', face: '#e4e4e7', faceText: '#3c3c40' })
    : dark ? { second: '#2b2f36', full: '#383d46', chosen: '#2b3038', tip: '#383d46', face: '#2f343c', faceText: '#d6dae0' } : { second: '#e8eaee', full: '#d9dce2', chosen: '#e8eaee', tip: '#222b39', face: '#e1e4e9', faceText: '#3a4352' };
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
      colorBgBase: t.surface, colorBgLayout: t.canvas, colorBgContainer: t.surface, colorBgElevated: t.raised, colorBgMask: t.mask, colorBgContainerDisabled: t.hover,
      colorFillQuaternary: t.hover, colorFillTertiary: t.sunken, colorFillSecondary: fill.second, colorFill: fill.full, colorFillAlter: t.hover, controlItemBgHover: t.hover, controlItemBgActive: blue.tint, controlItemBgActiveHover: blue.tint2,
      borderRadius: soft ? 10 : 8, borderRadiusSM: soft ? 8 : 6, borderRadiusXS: 4, borderRadiusLG: soft ? 14 : 12,
      fontFamily: soft ? SOFT_FONT : FONT, fontSize: 14, fontSizeSM: 13, fontSizeLG: 16, fontSizeHeading1: 26, fontSizeHeading2: 26, fontSizeHeading3: 26, fontSizeHeading4: 16, fontSizeHeading5: 14, lineHeightHeading3: 34 / 26, fontWeightStrong: 600,
      controlHeight: height, controlHeightSM: height - 6, controlHeightLG: height + 6, lineWidthFocus: 2,
      boxShadow: shadow, boxShadowSecondary: shadow, boxShadowTertiary: dark ? 'none' : '0 1px 2px rgba(24,33,47,.04)',
      motion: !window.matchMedia('(prefers-reduced-motion: reduce)').matches, motionDurationMid: '0.15s', motionDurationSlow: '0.2s',
    },
    components: {
      Layout: { headerBg: t.canvas, headerHeight: 60, headerPadding: 0, siderBg: 'transparent', bodyBg: t.canvas },
      Button: { fontWeight: 600, primaryShadow: 'none', dangerShadow: 'none', defaultShadow: dark ? 'none' : '0 1px 2px rgba(24,33,47,.05)', defaultBorderColor: t.edge, defaultHoverBorderColor: t.control, defaultHoverColor: t.text, defaultHoverBg: t.hover, defaultActiveBorderColor: t.control, defaultActiveColor: t.text, textHoverBg: t.sunken, paddingInline: 14,
        // White words on the lighter blue of a dark page are too faint (3.2:1): under the mouse a solid button gets darker, not lighter.
        ...(dark ? { colorPrimaryHover: mix(blue.solid, '#000000', 0.82), colorPrimaryActive: mix(blue.solid, '#000000', 0.76) } : {}),
        // The soft finish on a dark page: the one solid button is light with dark words, as the ink button is on a light page. Only the button: a tick or a switch keeps the gray.
        ...(soft && dark && blue.solid === '#6b6b74' ? { colorPrimary: '#ececef', colorPrimaryHover: '#d8d8dc', colorPrimaryActive: '#c9c9ce', primaryColor: '#17171a' } : {}) },
      Table: { headerBg: t.surface, headerColor: t.third, headerSplitColor: 'transparent', headerBorderRadius: 0, headerSortActiveBg: t.surface, headerSortHoverBg: t.hover, bodySortBg: 'transparent', cellPaddingBlock: 8, cellPaddingInline: 12, cellPaddingBlockMD: 11, cellPaddingInlineMD: 12, cellPaddingBlockSM: 7, cellPaddingInlineSM: 12, cellFontSize: 14, cellFontSizeMD: 14, cellFontSizeSM: 14, rowHoverBg: t.hover, rowSelectedBg: blue.tint, rowSelectedHoverBg: blue.tint2, borderColor: t.line, footerBg: t.surface },
      Tabs: { horizontalItemPadding: '10px 0', horizontalItemGutter: 24, titleFontSize: 14, itemColor: t.second, itemSelectedColor: t.ink, itemHoverColor: t.ink, itemActiveColor: t.ink, inkBarColor: t.coral, lineWidthBold: 2 },
      Card: { headerFontSize: 16, headerHeight: 44, headerPadding: 16, bodyPadding: 16, extraColor: t.second },
      Menu: { itemHeight: height, itemBorderRadius: soft ? 10 : 8, itemMarginInline: 0, itemSelectedBg: fill.chosen, itemSelectedColor: t.ink, itemHoverBg: t.sunken, itemColor: t.second, itemBg: 'transparent', subMenuItemBg: 'transparent' },
      Input: { activeShadow: `0 0 0 3px ${blue.tint2}`, hoverBorderColor: t.second },
      InputNumber: { hoverBorderColor: t.second, activeShadow: `0 0 0 3px ${blue.tint2}` },
      Select: { hoverBorderColor: t.second, activeOutlineColor: blue.tint2, optionSelectedBg: blue.tint, optionActiveBg: t.hover, optionSelectedFontWeight: 600 },
      DatePicker: { hoverBorderColor: t.second, activeShadow: `0 0 0 3px ${blue.tint2}` },
      Modal: { titleFontSize: 20, borderRadiusLG: soft ? 20 : 16 },
      Segmented: { trackBg: t.track, itemColor: t.second, itemSelectedBg: dark ? fill.full : '#ffffff', itemSelectedColor: t.ink },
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
      Tooltip: { colorBgSpotlight: fill.tip },
      Avatar: { colorTextPlaceholder: fill.face, colorTextLightSolid: fill.faceText },
    },
  };
}
