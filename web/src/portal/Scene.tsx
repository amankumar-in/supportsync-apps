/** The drawing at the top of a member's Home: a house under a morning sun, among hills and trees. Decoration only, drawn with the page's own colors
 *  (`styles/portal.css`, `.pt-scene`), so it follows light and dark by itself. */
export function HomeScene() {
  return (
    <svg className="pt-scene" viewBox="0 0 360 220" aria-hidden focusable="false">
      <circle className="is-glow" cx="262" cy="78" r="64" />
      <circle className="is-sun" cx="262" cy="78" r="36" />
      <path className="is-far" d="M0 220c24-62 92-92 150-70 46 18 92 20 132-6 30-18 56-20 78-10v86z" />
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
      <path className="is-near" d="M0 220c44-40 104-46 160-32 70 18 136 14 200-10v42z" />
    </svg>
  );
}
