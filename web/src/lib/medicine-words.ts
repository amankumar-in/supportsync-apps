// How a medicine reads on a card: the drug in bold, its strength after it, and how often it is taken with how much when it is more than one. "1 tablet" says nothing and is left out.

const STRENGTH = /^(.*?)\s+(\d[\d.,/-]*\s*(?:mg|mcg|g|mL|units?|%)(?:\/[\d.]*\s*\w+)?)(?=\s|$)(.*)$/i;
const ONE = /^(?:1|one)\s+(?:tablet|tab|capsule|cap)s?$/i;

export function medicineWords(name: string, dose: string | null, frequency: string | null): { name: string; strength: string; often: string } {
  const m = STRENGTH.exec(name);
  const rest = m ? m[3]!.replace(/\b(?:oral\s+)?(?:tablets?|capsules?)\b/i, '').trim() : '';
  const drug = m ? [m[1], rest].filter(Boolean).join(' ') : name;
  const squeeze = (s: string) => s.replace(/\s+/g, '').toLowerCase();
  const said = dose && !ONE.test(dose) && !(m && squeeze(m[2]!) === squeeze(dose)) ? dose : null;
  // A dose that is a strength stands beside the name, when the name has none of its own.
  const asStrength = Boolean(said && !m && /\d\s*(mg|mcg|g|mL|units?|%)\b/i.test(said));
  const often = asStrength || !said ? frequency ?? '' : [said, frequency ? frequency.charAt(0).toLowerCase() + frequency.slice(1) : null].filter(Boolean).join(', ');
  return { name: drug, strength: m ? m[2]! : asStrength ? said! : '', often };
}
