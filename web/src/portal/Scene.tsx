/** The drawing at the top of a member's Home: a house under a morning sun, among hills and trees. Decoration only, drawn with the page's own colors
 *  (`styles/portal.css`, `.pt-scene`), so it follows light and dark by itself. */
export function HomeScene() {
  return (
    <svg className="pt-scene" viewBox="0 0 360 236" aria-hidden focusable="false">
      <circle className="is-glow" cx="262" cy="78" r="64" />
      <circle className="is-sun" cx="262" cy="78" r="36" />
      <ellipse className="is-far" cx="180" cy="186" rx="176" ry="38" />
      <path className="is-cloud" d="M52 62a16 16 0 0 1 30-6 13 13 0 0 1 22 8 11 11 0 0 1-2 22H50a12 12 0 0 1 2-24z" />
      <g className="is-tree"><rect x="76" y="132" width="8" height="38" rx="3" /><circle cx="80" cy="118" r="26" /><circle cx="62" cy="134" r="16" /><circle cx="98" cy="134" r="16" /></g>
      <g className="is-house">
        <path className="is-roof" d="M118 124l56-46 56 46z" />
        <rect className="is-wall" x="130" y="122" width="88" height="62" rx="3" />
        <rect className="is-door" x="164" y="144" width="22" height="40" rx="3" />
        <rect className="is-pane" x="140" y="136" width="16" height="16" rx="2" /><rect className="is-pane" x="194" y="136" width="16" height="16" rx="2" />
        <rect className="is-roof" x="196" y="82" width="12" height="26" rx="2" />
      </g>
      <g className="is-tree"><rect x="286" y="150" width="6" height="26" rx="3" /><circle cx="289" cy="138" r="18" /></g>
      <ellipse className="is-near" cx="184" cy="204" rx="150" ry="26" />
    </svg>
  );
}

/** What a page with one thing on it shows beside its words: a paper, or a heart with its line.
 *  Decoration only, drawn with the page's own colors (`.pt-picture`). Precedent: the drawn "nothing booked" card of Zocdoc. */
export type PictureKind = 'paper' | 'health';
export function Picture({ kind }: { kind: PictureKind }) {
  return (
    <svg className="pt-picture" viewBox="0 0 200 150" aria-hidden focusable="false">
      <path className="is-ground" d="M30 96C14 62 42 20 88 18s96 14 98 56-30 62-78 62-66-14-78-40z" />
      <circle className="is-dot" cx="172" cy="28" r="7" /><circle className="is-dot" cx="22" cy="120" r="5" />
      {kind === 'paper' && <g><rect className="is-back" x="70" y="26" width="72" height="92" rx="10" transform="rotate(7 106 72)" /><rect className="is-sheet" x="60" y="28" width="74" height="94" rx="10" /></g>}
      {kind === 'paper' && <g><rect className="is-main" x="72" y="42" width="30" height="8" rx="4" />{[60, 74, 88, 102].map((y, i) => <rect key={y} className="is-line" x="72" y={y} width={i === 3 ? 30 : 50} height="6" rx="3" />)}</g>}
      {kind === 'health' && <g><rect className="is-back" x="112" y="34" width="34" height="74" rx="17" transform="rotate(24 129 71)" /><path className="is-main" d="M92 118C64 99 48 84 48 65c0-14 10-24 23-24 9 0 16 5 21 13 5-8 12-13 21-13 13 0 23 10 23 24 0 19-16 34-44 53z" /><path className="is-cut" d="M58 78h17l8-15 13 28 9-13h21" /></g>}
    </svg>
  );
}

/** The picture beside the member sign-in: the same house, seen from further away, in a whole morning landscape that fills its side to the edges
 *  (on a phone its lower part is the band above the form). Decoration only, in the page's own colors (`.pt-vista` in `styles/portal.css`). */
export function WelcomeScene() {
  const tree = (x: number, y: number, s: number) => <g transform={`translate(${x} ${y}) scale(${s})`}><rect className="v-deep" x="-4" y="0" width="8" height="34" rx="3" /><circle className="v-deep" cx="0" cy="-12" r="26" /><circle className="v-deep" cx="-18" cy="4" r="16" /><circle className="v-deep" cx="18" cy="4" r="16" /></g>;
  const pine = (x: number, y: number, s: number) => <g transform={`translate(${x} ${y}) scale(${s})`} fillOpacity="0.55"><rect className="v-deep" x="-3" y="0" width="6" height="16" /><path className="v-deep" d="M0-64l22 34h-12l18 30h-56l18-30h-12z" /></g>;
  return (
    <svg className="pt-vista" viewBox="0 0 800 900" preserveAspectRatio="xMidYMax slice" aria-hidden focusable="false">
      <circle className="v-sun" cx="590" cy="470" r="230" fillOpacity="0.1" /><circle className="v-sun" cx="590" cy="470" r="160" fillOpacity="0.16" /><circle className="v-sun" cx="590" cy="470" r="96" />
      <g className="v-ink" fillOpacity="0.9"><path d="M96 250a30 30 0 0 1 56-12 25 25 0 0 1 42 15 21 21 0 0 1-4 42H92a23 23 0 0 1 4-45z" /></g>
      <g className="v-ink" fillOpacity="0.55"><path d="M470 150a24 24 0 0 1 45-10 20 20 0 0 1 34 12 17 17 0 0 1-3 34h-79a18 18 0 0 1 3-36z" /><path d="M250 520a18 18 0 0 1 34-7 15 15 0 0 1 25 9 13 13 0 0 1-2 25h-59a14 14 0 0 1 2-27z" /></g>
      <g className="v-line" fill="none"><path d="M300 330q10-12 20 0q10-12 20 0" /><path d="M360 372q8-10 16 0q8-10 16 0" /><path d="M660 250q9-11 18 0q9-11 18 0" /></g>
      <path className="v-deep" fillOpacity="0.2" d="M0 640C140 560 300 590 420 640S680 560 800 610V900H0z" />
      {pine(96, 612, 0.9)}{pine(140, 606, 0.65)}{pine(700, 590, 0.8)}{pine(742, 596, 1.05)}
      <path className="v-deep" fillOpacity="0.34" d="M0 726C160 640 340 650 480 716S720 706 800 676V900H0z" />
      {tree(226, 664, 1.25)}{tree(520, 690, 0.8)}{tree(566, 700, 0.55)}
      <g>
        <rect className="v-roof" x="398" y="584" width="16" height="36" rx="3" />
        <path className="v-roof" d="M276 634l84-70 84 70z" />
        <rect className="v-ink" x="294" y="630" width="132" height="88" rx="4" />
        <rect className="v-door" x="344" y="662" width="32" height="56" rx="4" />
        <rect className="v-sun" x="308" y="648" width="24" height="24" rx="3" /><rect className="v-sun" x="388" y="648" width="24" height="24" rx="3" />
        <circle className="v-sun" cx="369" cy="692" r="2.5" />
      </g>
      <path className="v-ink" fillOpacity="0.4" d="M344 718h32c6 40 60 62 44 104s-30 50-26 78h-70c2-34 40-52 44-86s-24-52-24-96z" />
      <path className="v-deep" fillOpacity="0.5" d="M0 812C200 736 420 762 560 806S740 794 800 772V900H0z" />
      <g className="v-sun"><circle cx="120" cy="842" r="5" /><circle cx="150" cy="856" r="4" /><circle cx="96" cy="866" r="4" /><circle cx="640" cy="842" r="5" /><circle cx="672" cy="856" r="4" /><circle cx="706" cy="838" r="4" /></g>
      <g className="v-ink"><circle cx="186" cy="850" r="4" /><circle cx="612" cy="866" r="4" /><circle cx="64" cy="842" r="3" /></g>
    </svg>
  );
}
