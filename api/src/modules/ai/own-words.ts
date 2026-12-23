/** A field for the member's own words is never written by software. */
export const ownWords = (field: string, label: string): boolean => /member_(words|response|priorities|goals)|own_words|quote|signature|attest/i.test(field) || /own words|member.{0,3}s words|in (the member|(their|his|her) (own )?words)|what the member said|quote|member response|signature/i.test(label);
