// Reads who somebody is from a photo of a business card or of the cover sheet of a paper referral. Nothing is saved: the values start a new
// contact or lead, which a person checks and saves. The photo itself is not kept. The reading happens on our own server (cards/ocr.ts).
import { SURE } from '../cards/read-card.js';
const TITLES = /\b(director|manager|coordinator|supervisor|officer|president|chief|ceo|cfo|coo|administrator|specialist|navigator|liaison|counselor|therapist|nurse|physician|doctor|social worker|case worker|care manager|planner|analyst|assistant|associate|representative|consultant|lead|head of|partner|owner|founder|principal|pharmacist|outreach|intake|discharge)\b/i;
const DEGREES = /[,\s]+(?:(?:MD|DO|RN|NP|PA|PA-C|LCSW|LMFT|LPCC|LVN|MSW|ASW|MPH|MBA|MSN|BSN|PhD|PsyD|PharmD|CHW|CADC|FNP|DNP|Esq|Jr|Sr|II|III)\.?)(?=[,\s]|$)/gi;
const COMPANY = /\b(inc|llc|llp|corp|corporation|company|co|clinic|hospital|health|healthcare|medical|center|centre|services|foundation|network|county|city of|department of|agency|association|group|institute|university|college|church|ministries|shelter|housing|mission|partners|plan|pharmacy|rehab|recovery|community|society|coalition|alliance)\b/i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/i;
const PHONE = /(?:\+?1[\s.-]*)?\(?([2-9]\d{2})\)?[\s.\-/]*(\d{3})[\s.-]*(\d{4})(?!\d)/g;
const EXT = /^\s*(?:,|#|x|ext\.?|extension)\s*:?\s*(\d{1,6})\b/i;
const SITE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:org|com|net|gov|edu|health|care|us)(?:\/\S*)?/i;
const PLACE = /^(.*?)[,\s]*\b(CA|California|AZ|NV|OR|WA|NY|TX)\b\.?,?\s+(\d{5}(?:-\d{4})?)\b/i;
const STREET = /^\s*(?:P\.?\s?O\.?\s?Box\s+\d+|\d{1,6}\s+[A-Za-z0-9.' ]+\b(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway|suite|ste|circle|cir|plaza|broadway)\b.*)/i;
/** What is written before a value on a cover sheet. The people a referral is about and for are never read. */
const LABEL = /^\s*(from|sender|sent by|contact(?: person| name)?|name|organization|agency|company|facility|department|dept|title|position|phone|telephone|tel|office|direct|mobile|cell|fax|e-?mail|npi)\s*(?:#|no\.?|number)?\s*[:|]\s*(.+)$/i;
const OTHERS = /^\s*(to|attn|attention|re|regarding|subject|patient|client|member|recipient|dob|date of birth|birth ?date|cin|medi-cal|mrn|ssn|diagnosis|reason|comments?|message|date|pages?|number of pages|confidential\w*)\b.*/i;
const textOf = (l) => l.words.map((w) => w.text).join(' ').trim();
const lowest = (l) => (l.words.length ? Math.min(...l.words.map((w) => w.confidence)) : 0);
const proper = (s) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, a, b) => a + b.toUpperCase()) : s);
const isName = (s) => /^[A-Z][A-Za-z'’.-]*(?:\s+(?:[A-Z]\.?|[A-Z][A-Za-z'’-]+|de|la|del|van|von|y)){1,4}$/.test(s) && !/\d/.test(s);
export function readPerson(lines) {
    const values = {};
    const unsure = new Set();
    const used = new Set();
    const set = (key, value, i) => { const v = value?.trim().replace(/^[\s,;:|•·-]+|[\s,;:|•·-]+$/g, ''); if (!v || values[key])
        return; values[key] = v; used.add(i); if (lowest(lines[i]) < SURE)
        unsure.add(key); };
    const name = (raw, i) => {
        const clean = raw.replace(DEGREES, '').replace(/[,.]+$/, '').trim();
        const turned = /^([A-Za-z'’-]+),\s*([A-Za-z'’ .-]+)$/.exec(clean);
        const parts = proper(turned ? `${turned[2]} ${turned[1]}` : clean).split(/\s+/).filter((p) => !/^(dr|mr|mrs|ms|mx)\.?$/i.test(p));
        if (parts.length < 2)
            return;
        const particle = parts.findIndex((p, n) => n > 0 && /^(de|la|del|van|von|y)$/i.test(p));
        const at = particle > 0 ? particle : parts.length - 1;
        set('first_name', parts.slice(0, at).filter((p, n) => n === 0 || !/^[A-Z]\.?$/.test(p)).join(' '), i);
        set('last_name', parts.slice(at).join(' '), i);
    };
    const texts = lines.map(textOf);
    const sheet = texts.filter((t) => LABEL.test(t) || /^\s*(to|re|attn|fax|patient|client|member)\b.*:/i.test(t)).length >= 3;
    texts.forEach((text, i) => {
        if (OTHERS.test(text) && (sheet || /:/.test(text))) {
            used.add(i);
            return;
        }
        const mail = EMAIL.exec(text.replace(/\s*@\s*/, '@'));
        if (mail)
            set('email', mail[0].toLowerCase(), i);
        const label = LABEL.exec(text);
        const word = label?.[1]?.toLowerCase() ?? '';
        if (label && /^(from|sender|sent by|contact|name)/.test(word)) {
            if (COMPANY.test(label[2]))
                set('company', label[2], i);
            else
                name(label[2], i);
            used.add(i);
        }
        else if (label && /^(organization|agency|company|facility)/.test(word))
            set('company', label[2], i);
        else if (label && /^dep/.test(word))
            set('department', label[2], i);
        else if (label && /^(title|position)/.test(word))
            set('job_title', label[2], i);
        const npi = /\bNPI\D{0,4}(\d{10})\b/i.exec(text);
        if (npi) {
            set('npi', npi[1], i);
            return;
        }
        for (const m of text.matchAll(PHONE)) {
            const before = text.slice(0, m.index).split(/[|•·]|\d{4}/).at(-1).toLowerCase();
            const number = `${m[1]}${m[2]}${m[3]}`;
            const key = /\bf(ax|x)?\b\.?:?/.test(before) ? 'fax' : /\b(m|c|mobile|cell)\b/.test(before) ? 'mobile' : 'phone';
            set(key, number, i);
            if (key === 'phone' && values.phone === number) {
                const ext = EXT.exec(text.slice(m.index + m[0].length));
                if (ext)
                    set('extension', ext[1], i);
            }
            used.add(i);
        }
        const site = mail ? null : SITE.exec(text);
        if (site)
            set('website', /^https?:/i.test(site[0]) ? site[0] : `https://${site[0].toLowerCase()}`, i);
        const place = PLACE.exec(text);
        if (place) {
            set('state', /^cal/i.test(place[2]) ? 'CA' : place[2].toUpperCase(), i);
            set('zip', place[3], i);
            const parts = place[1].split(',').map((p) => p.trim()).filter(Boolean);
            if (parts.length > 1 && /\d/.test(parts[0])) {
                set('street', parts.slice(0, -1).join(', '), i);
            }
            if (parts.length && !(parts.length === 1 && /^\d/.test(parts[0])))
                set('city', parts.at(-1), i);
        }
        else if (STREET.test(text) && !mail)
            set('street', text, i);
    });
    const free = () => texts.map((text, i) => ({ text, i })).filter(({ text, i }) => !used.has(i) && text.length > 2);
    if (!sheet) {
        // The name is the line that looks like one, first the line that also stands in the email address.
        if (!values.last_name) {
            const box = values.email?.split('@')[0]?.replace(/[^a-z]/g, '') ?? '';
            const people = free().filter(({ text }) => isName(proper(text.replace(DEGREES, '').replace(/[,.]+$/, '').trim())) && !COMPANY.test(text) && !TITLES.test(text));
            const hit = people.find(({ text }) => box && text.replace(DEGREES, '').toLowerCase().split(/[^a-z]+/).some((p) => p.length > 2 && box.includes(p))) ?? people[0];
            if (hit)
                name(hit.text, hit.i);
        }
        const site = (values.email?.split('@')[1] ?? values.website ?? '').replace(/^https?:\/\/(www\.)?/, '').split('.')[0];
        if (!values.company) {
            const list = free().filter(({ text }) => !TITLES.test(text) || /\b(inc|llc|corp)\b/i.test(text));
            const squash = (s) => s.toLowerCase().replace(/[^a-z]/g, '');
            const hit = list.find(({ text }) => site.length > 3 && (squash(text).includes(site) || (squash(text).length > 4 && site.includes(squash(text))))) ?? list.find(({ text }) => COMPANY.test(text));
            if (hit)
                set('company', proper(hit.text), hit.i);
        }
        if (!values.job_title) {
            const hit = free().find(({ text }) => TITLES.test(text));
            if (hit)
                set('job_title', proper(hit.text), hit.i);
        }
    }
    return { values, unsure: [...unsure] };
}
