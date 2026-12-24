/** Medi-Cal numbers are stored encrypted. In a question to the database one is found by its key: `cin__match = '${await cinKey(agencyId, '91234567A')}'`. */
export const cinKey = async (agencyId: string, cin: string): Promise<string> => (await import('../src/db/tags.js')).matchKey(agencyId, 'cin', cin);
