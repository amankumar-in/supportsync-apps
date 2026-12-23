// Keeps the first customer's name and internal research references out of workflow text. The names come from
// the environment (SCRUB_NAMES="Short name,Legal name"), never from the repository, which is public.
export const namesFromEnv = () => (process.env.SCRUB_NAMES ?? '').split(',').map((n) => n.trim()).filter(Boolean);
const esc = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function makeScrub(customerNames) {
    return (text) => {
        let out = text.replace(/\s*\(dba [^)]+\)/gi, '').replace(/\bdba [A-Z][\w&' ]+?(?=[,.:;)]|$)/g, '');
        for (const name of customerNames) {
            out = out.replace(new RegExp(`\\b${esc(name)}['’]s workbook\\b`, 'g'), 'the agency’s own policy').replace(new RegExp(`\\(${esc(name)} workbook\\)`, 'g'), '(agency policy)')
                .replace(new RegExp(`,?\\s*via ${esc(name)} workbook`, 'g'), '').replace(new RegExp(`\\b${esc(name)} workbook\\b`, 'g'), 'agency policy')
                .replace(new RegExp(`[;,]?\\s*${esc(name)} Meeting Brief item [A-Z0-9-]+\\.?`, 'g'), '.')
                .replace(new RegExp(`\\b${esc(name)}['’]s\\b`, 'g'), 'the agency’s').replace(new RegExp(`\\b${esc(name)}\\b`, 'g'), 'the agency');
        }
        return out
            .replace(/\s*\(workbook item [A-Z0-9-]+\)/g, '').replace(/Open questions? [A-Z]+-?Q?\d+(?:\s+and\s+[A-Z]+-?\d+)*[;.]?\s*/g, '')
            .replace(/\s*\((?:BL|OQ|A-Q)-?[A-Z0-9]+\)/g, '').replace(/\bFounder direction\b/g, 'Product decision').replace(/\bSupport Sync\b/g, 'SupportSync')
            .replace(/\b(named|an?|authorized|each) the agency\b/g, '$1 agency').replace(/\bthe the agency\b/g, 'the agency').replace(/\s+:/g, ':')
            .replace(/the agency x CenCal/gi, 'Agency x CenCal').replace(/\.\s*\./g, '.').replace(/[ \t]{2,}/g, ' ')
            .replace(/(^|[.!?]\s+)the agency/g, (_m, lead) => `${lead}The agency`);
    };
}
const INTERNAL = /\b(?:BL|OQ|ROLE|A-Q|SCMI)-?[A-Z0-9]+|\bblocker [A-Z]\d+|Master scope|digest \d+|workbook|Meeting Brief|Open questions?/i;
/** Every string in a value, scrubbed; authoring notes and internal build references are dropped. */
export function scrubDeep(value, scrub, customerNames) {
    if (typeof value === 'string')
        return scrub(value);
    if (Array.isArray(value))
        return value.map((v) => scrubDeep(v, scrub, customerNames));
    if (value && typeof value === 'object') {
        // Authoring notes that cite internal documents are dropped; plain explanations are kept.
        return Object.fromEntries(Object.entries(value).filter(([k, v]) => k !== 'build' && !(k === 'note' && typeof v === 'string' && INTERNAL.test(v)))
            .map(([k, v]) => [k, k === 'datasetLane' && typeof v === 'string' && customerNames.some((n) => n.toLowerCase() === v.toLowerCase()) ? 'agency' : scrubDeep(v, scrub, customerNames)]));
    }
    return value;
}
