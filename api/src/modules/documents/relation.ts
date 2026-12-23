// How a signer's relationship to the member is written for a person to read. What is kept is the list's value and what gives
// them authority ("sibling, Power of attorney"); on a screen or a page it is the list's own words, and the authority is left
// out when it only says the relationship again.
import { picklistOptions } from '../../platform/engine.js';

const SPANISH: Record<string, string> = {
  parent: 'Padre o madre', legal_guardian: 'Tutor legal', spouse_or_partner: 'Cónyuge o pareja', child: 'Hijo o hija', sibling: 'Hermano o hermana', other_relative: 'Otro familiar',
  friend: 'Amigo o amiga', conservator: 'Curador', authorized_representative: 'Representante autorizado', foster_parent: 'Padre o madre de crianza', social_worker: 'Trabajador social', other: 'Otro',
};

export async function relationWords(agencyId: string): Promise<(stored: string | null | undefined, spanish?: boolean) => string | null> {
  const list = await picklistOptions(agencyId, 'relationship');
  return (stored, spanish = false) => {
    const [first, ...rest] = String(stored ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (!first) return null;
    const known = list.find((o) => o.value === first || o.label.toLowerCase() === first.toLowerCase() || SPANISH[o.value]?.toLowerCase() === first.toLowerCase());
    const words = known ? (spanish ? SPANISH[known.value] ?? known.label : known.label) : first;
    const basis = rest.join(', ');
    const again = [words, known?.label, known?.value].some((x) => x?.toLowerCase() === basis.toLowerCase());
    return basis && !again ? `${words}, ${basis}` : words;
  };
}
