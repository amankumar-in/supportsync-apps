import { theme as antdTheme, type ThemeConfig } from 'antd';
import design from 'virtual:design-values';

/**
 * The Ant Design side of the design standard (docs/engineering.md, "Design standard"). No color, size or font is written here: every one is read from
 * styles/design.css, which our own parts use too. The one solid button is ink; a link is blue; coral is for where you are, what comes next and what
 * AI prepared; crimson for errors only, amber for late work. An agency's own color (Agency profile, Branding) replaces the ink of the buttons only.
 */

/**
 * The finish of the whole app, one setting. `plain` is the earlier look. `soft` follows Linear: one soft gray scale without a blue cast, no hairlines,
 * bars and tabs that float as white pills, round buttons, and a person's initials in calm colors. It changes no layout: every part stays where it is.
 * Its values and its rules stand in styles/design.css and apply only while the page says `data-finish="soft"` (set in main.tsx from this constant).
 * The owner chose `soft` for the whole app on 2026-12-25; VITE_FINISH=plain shows the earlier look.
 */
export type Finish = 'plain' | 'soft';
export const FINISH: Finish = import.meta.env?.VITE_FINISH === 'plain' ? 'plain' : 'soft';
const LOOKS = design[FINISH];

export const DEFAULT_BRAND = LOOKS.light['--ss-brand']!;
/** Colors offered to an agency: white words can be read on each. */
export const BRAND_CHOICES = [DEFAULT_BRAND, ...[2, 3, 4, 5, 6, 7, 8].map((i) => LOOKS.light[`--ss-brand-${i}`]!)];

/** The values of one look by name (`word('canvas')` is --ss-canvas), and as a number where Ant Design wants pixels or seconds without a unit. */
function read(dark: boolean) {
  const values = LOOKS[dark ? 'dark' : 'light'];
  const word = (name: string): string => { const value = values[`--ss-${name}`]; if (value === undefined) throw new Error(`styles/design.css has no --ss-${name}`); return value; };
  return { word, px: (name: string): number => parseFloat(word(name)) };
}

function mix(hex: string, base: string, weight: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [parse(hex), parse(base)];
  return `#${a.map((v, i) => Math.round(v * weight + b[i]! * (1 - weight)).toString(16).padStart(2, '0')).join('')}`;
}

const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** The blue and its tints. The default blue has hand-chosen steps; an agency's color gets steps mixed from it. */
function action(chosen: string, dark: boolean, surface: string) {
  const { word } = read(dark); const white = word('white'); const black = word('black');
  if (chosen.toLowerCase() === DEFAULT_BRAND) {
    return { solid: word('action'), hover: word('action-hover'), link: word('action-link'), linkHover: word('action-link-hover'), tint: word('action-tint'), tint2: word('action-tint-2'), edge: word('action-edge') };
  }
  // Deep colors vanish on a dark page, so dark mode lifts them until controls meet 3:1. White button text then still meets 4.5:1. A light color that an agency chose before the check on Agency profile is darkened for the same reason.
  let solid = chosen; for (let step = 1; step <= 60 && contrast(solid, white) < 4.5; step += 1) solid = mix(chosen, black, 1 - step / 100);
  if (dark) { const from = solid; for (let step = 1; step <= 60 && contrast(solid, surface) < 3; step += 1) solid = mix(from, white, 1 - step / 100); }
  return {
    solid, hover: dark ? mix(solid, white, 0.86) : mix(solid, black, 0.84), link: dark ? mix(solid, white, 0.55) : solid, linkHover: dark ? mix(solid, white, 0.45) : mix(solid, black, 0.82),
    tint: mix(solid, surface, dark ? 0.22 : 0.08), tint2: mix(solid, surface, dark ? 0.3 : 0.15), edge: mix(solid, surface, dark ? 0.5 : 0.32),
  };
}

/** `touch` is a tablet or a phone: controls grow to 40 px there (44 px on a phone, in app.css). */
export function buildTheme(primaryColor: string | undefined, dark: boolean, compact: boolean, touch = false): ThemeConfig {
  const algorithms = [dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm];
  if (compact) algorithms.push(antdTheme.compactAlgorithm);
  const soft = FINISH === 'soft';
  const { word, px } = read(dark);
  const t = {
    ink: word('ink'), text: word('words'), second: word('words-second'), third: word('words-third'), faint: word('words-faint'), line: word('line'), control: word('control-edge'), edge: word('edge'), hover: word('hover'), sunken: word('surface-sunken'), track: word('track'),
    canvas: word('canvas'), surface: word('surface'), raised: word('surface-raised'), coral: word('coral'), step: word('step'), none: word('none-bg'), mask: word('mask-dialog'),
    good: [word('good'), word('good-bg'), word('good-edge')], warn: [word('warn-control'), word('warn-bg'), word('warn-edge')], bad: [word('bad'), word('bad-bg'), word('bad-edge')], badDeep: word('bad-deep'),
  };
  const blue = action(/^#[0-9a-fA-F]{6}$/.test(primaryColor ?? '') ? primaryColor! : DEFAULT_BRAND, dark, t.surface);
  const height = px(touch ? 'control-touch' : compact ? 'control-compact' : 'control');
  const shadow = word('shadow'); const glow = `0 0 0 ${word('focus-glow')} ${blue.tint2}`;
  const fill = { second: word('fill-second'), full: word('fill-full'), chosen: word('fill-chosen'), tip: word('tip'), face: word('avatar'), faceText: word('avatar-text') };
  return {
    algorithm: algorithms,
    cssVar: { key: 'ss' },
    token: {
      colorPrimary: blue.solid, colorPrimaryHover: blue.hover, colorPrimaryActive: blue.hover, colorPrimaryBg: blue.tint, colorPrimaryBgHover: blue.tint2, colorPrimaryBorder: blue.edge, colorPrimaryBorderHover: blue.solid,
      colorPrimaryText: blue.link, colorPrimaryTextHover: blue.linkHover, colorPrimaryTextActive: blue.linkHover, colorLink: blue.link, colorLinkHover: blue.linkHover, colorLinkActive: blue.linkHover,
      // The library's preset names, in our own steps, for colored tags and options an agency picks.
      blue: word('preset-blue'), geekblue: word('preset-geekblue'), cyan: word('preset-cyan'), green: word('preset-green'), lime: word('preset-lime'), gold: word('preset-gold'), orange: word('preset-orange'), volcano: word('preset-volcano'), red: word('preset-red'), magenta: word('preset-magenta'), purple: word('preset-purple'),
      colorInfo: blue.solid, colorInfoBg: blue.tint, colorInfoBorder: blue.edge, colorInfoText: blue.link,
      colorSuccess: t.good[0], colorSuccessBg: t.good[1], colorSuccessBorder: t.good[2], colorSuccessText: t.good[0],
      colorWarning: t.warn[0], colorWarningBg: t.warn[1], colorWarningBorder: t.warn[2], colorWarningText: t.warn[0],
      colorError: t.bad[0], colorErrorBg: t.bad[1], colorErrorBorder: t.bad[2], colorErrorText: t.bad[0], colorErrorHover: t.badDeep, colorErrorActive: t.badDeep, colorErrorBorderHover: t.badDeep,
      colorText: t.text, colorTextHeading: t.ink, colorTextSecondary: t.second, colorTextTertiary: t.third, colorTextDescription: t.third, colorTextPlaceholder: t.third, colorTextQuaternary: t.third, colorTextDisabled: t.faint, colorTextLabel: t.second, colorIcon: t.second, colorIconHover: t.ink,
      // Control edges meet the 3:1 contrast minimum against their surface.
      colorBorder: t.control, colorBorderSecondary: t.line, colorSplit: t.line,
      colorBgBase: t.surface, colorBgLayout: t.canvas, colorBgContainer: t.surface, colorBgElevated: t.raised, colorBgMask: t.mask, colorBgContainerDisabled: t.hover,
      colorFillQuaternary: t.hover, colorFillTertiary: t.sunken, colorFillSecondary: fill.second, colorFill: fill.full, colorFillAlter: t.hover, controlItemBgHover: t.hover, controlItemBgActive: blue.tint, controlItemBgActiveHover: blue.tint2,
      borderRadius: px('radius'), borderRadiusSM: px('radius-small'), borderRadiusXS: px('radius-mark'), borderRadiusLG: px('radius-large'),
      fontFamily: word('font'), fontSize: px('text-body'), fontSizeSM: px('text-small'), fontSizeLG: px('text-section'), fontSizeHeading1: px('text-title'), fontSizeHeading2: px('text-title'), fontSizeHeading3: px('text-title'), fontSizeHeading4: px('text-section'), fontSizeHeading5: px('text-body'), lineHeightHeading3: px('line-title') / px('text-title'), fontWeightStrong: px('weight-strong'),
      controlHeight: height, controlHeightSM: height - px('control-step'), controlHeightLG: height + px('control-step'), lineWidthFocus: px('focus-width'),
      boxShadow: shadow, boxShadowSecondary: shadow, boxShadowTertiary: dark ? 'none' : word('shadow-low'),
      motion: !window.matchMedia('(prefers-reduced-motion: reduce)').matches, motionDurationMid: word('motion'), motionDurationSlow: word('motion-slow'),
    },
    components: {
      Layout: { headerBg: t.canvas, headerHeight: px('bar'), headerPadding: 0, siderBg: 'transparent', bodyBg: t.canvas },
      Button: { fontWeight: px('weight-strong'), primaryShadow: 'none', dangerShadow: 'none', defaultShadow: dark ? 'none' : word('shadow-button'), defaultBorderColor: t.edge, defaultHoverBorderColor: t.control, defaultHoverColor: t.text, defaultHoverBg: t.hover, defaultActiveBorderColor: t.control, defaultActiveColor: t.text, textHoverBg: t.sunken, paddingInline: px('button-pad'),
        // White words on the lighter blue of a dark page are too faint (3.2:1): under the mouse a solid button gets darker, not lighter.
        ...(dark ? { colorPrimaryHover: mix(blue.solid, word('black'), 0.82), colorPrimaryActive: mix(blue.solid, word('black'), 0.76) } : {}),
        // The soft finish on a dark page: the one solid button is light with dark words, as the ink button is on a light page. Only the button: a tick or a switch keeps the gray.
        ...(soft && dark && blue.solid === word('action') ? { colorPrimary: word('solid-inverse'), colorPrimaryHover: word('solid-inverse-hover'), colorPrimaryActive: word('solid-inverse-active'), primaryColor: word('solid-inverse-words') } : {}) },
      Table: { headerBg: t.surface, headerColor: t.third, headerSplitColor: 'transparent', headerBorderRadius: 0, headerSortActiveBg: t.surface, headerSortHoverBg: t.hover, bodySortBg: 'transparent', cellPaddingBlock: px('cell-y'), cellPaddingInline: px('cell-x'), cellPaddingBlockMD: px('cell-y-middle'), cellPaddingInlineMD: px('cell-x'), cellPaddingBlockSM: px('cell-y-small'), cellPaddingInlineSM: px('cell-x'), cellFontSize: px('text-body'), cellFontSizeMD: px('text-body'), cellFontSizeSM: px('text-body'), rowHoverBg: t.hover, rowSelectedBg: blue.tint, rowSelectedHoverBg: blue.tint2, borderColor: t.line, footerBg: t.surface },
      Tabs: { horizontalItemPadding: '10px 0', horizontalItemGutter: px('24'), titleFontSize: px('text-body'), itemColor: t.second, itemSelectedColor: t.ink, itemHoverColor: t.ink, itemActiveColor: t.ink, inkBarColor: t.coral, lineWidthBold: 2 },
      Card: { headerFontSize: px('text-section'), headerHeight: px('card-head'), headerPadding: px('16'), bodyPadding: px('16'), extraColor: t.second },
      Menu: { itemHeight: height, itemBorderRadius: px('radius'), itemMarginInline: 0, itemSelectedBg: fill.chosen, itemSelectedColor: t.ink, itemHoverBg: t.sunken, itemColor: t.second, itemBg: 'transparent', subMenuItemBg: 'transparent' },
      Input: { activeShadow: glow, hoverBorderColor: t.second },
      InputNumber: { hoverBorderColor: t.second, activeShadow: glow },
      Select: { hoverBorderColor: t.second, activeOutlineColor: blue.tint2, optionSelectedBg: blue.tint, optionActiveBg: t.hover, optionSelectedFontWeight: px('weight-strong') },
      DatePicker: { hoverBorderColor: t.second, activeShadow: glow },
      Modal: { titleFontSize: px('text-lead'), borderRadiusLG: px('radius-dialog') },
      Segmented: { trackBg: t.track, itemColor: t.second, itemSelectedBg: dark ? fill.full : word('segment-chosen'), itemSelectedColor: t.ink },
      Tag: { defaultBg: t.none, defaultColor: t.second },
      Alert: { defaultPadding: '10px 14px', withDescriptionPadding: '14px' },
      Steps: { colorPrimary: t.step },
      Progress: { remainingColor: t.line, defaultColor: blue.solid },
      Pagination: { itemActiveColor: t.ink, itemActiveColorHover: t.ink, itemActiveBg: 'transparent' },
      Rate: { starBg: t.control, starColor: blue.solid },
      Badge: { dotSize: px('badge-dot'), colorError: t.step },
      Form: { labelColor: t.text, labelFontSize: px('text-body'), verticalLabelPadding: `0 0 ${word('4')}` },
      Descriptions: { labelColor: t.third },
      Statistic: { titleFontSize: px('text-small'), contentFontSize: px('text-lead') },
      Breadcrumb: { linkColor: t.third, separatorColor: t.faint },
      Drawer: { footerPaddingBlock: px('12') },
      Tooltip: { colorBgSpotlight: fill.tip },
      Avatar: { colorTextPlaceholder: fill.face, colorTextLightSolid: fill.faceText },
    },
  };
}
