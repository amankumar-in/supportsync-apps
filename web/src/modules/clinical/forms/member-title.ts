/** A screening tool's title as somebody filling it in reads it: "AUDIT-C (alcohol use screen)" is "Alcohol use screen". The tool keeps its own name on the chart. */
export function memberTitle(title: string): string {
  const inside = /^[A-Z][A-Z0-9-]+\s*\((.+)\)$/.exec(title)?.[1];
  return inside ? inside.charAt(0).toUpperCase() + inside.slice(1) : title;
}
