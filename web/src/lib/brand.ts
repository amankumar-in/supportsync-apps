// The agency's color, for pages outside the staff app: the member website and the sign-in page. The staff app takes it from the agency itself (App.tsx).
import { createContext, useContext, useEffect } from 'react';

export const BrandContext = createContext<(color: string | undefined) => void>(() => undefined);
/** Shows the page in this color. Nothing changes while it is not known; null is an agency without one, or no agency. */
export function useBrand(color: string | null | undefined): void {
  const set = useContext(BrandContext); useEffect(() => { if (color !== undefined) set(color ?? undefined); }, [color, set]);
}
