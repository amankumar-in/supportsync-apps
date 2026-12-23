const overlap = (a, b) => (a.from ?? '0000') <= (b.to ?? '9999') && (b.from ?? '0000') <= (a.to ?? '9999');
const mediCal = (c) => c.type.startsWith('medi_cal');
export function coverageWarnings(all, today) {
    const live = all.filter((c) => c.active);
    const now = live.filter((c) => (c.from ?? '0000') <= today && (c.to ?? '9999') >= today);
    const out = [];
    live.forEach((a, i) => live.slice(i + 1).forEach((b) => { if ((a.rank ?? 1) === (b.rank ?? 1) && overlap(a, b))
        out.push({ key: `rank:${a.id}:${b.id}`, message: `${a.name} and ${b.name} have the same payer order for the same dates.`, coverage_ids: [a.id, b.id] }); }));
    // Medi-Cal pays after every other health coverage.
    for (const m of now.filter(mediCal))
        for (const o of now.filter((c) => !mediCal(c) && !['grant', 'county', 'self_pay'].includes(c.type)))
            if ((o.rank ?? 1) > (m.rank ?? 1))
                out.push({ key: `last:${m.id}:${o.id}`, message: `Medi-Cal pays last. ${o.name} is listed after ${m.name}.`, coverage_ids: [m.id, o.id] });
    const original = now.find((c) => c.type === 'medicare_b');
    const advantage = now.find((c) => c.type === 'medicare_advantage');
    if (original && advantage)
        out.push({ key: `advantage:${original.id}`, message: `${advantage.name} replaces original Medicare while the member is in it. End one of the two for these dates.`, coverage_ids: [original.id, advantage.id] });
    return out;
}
/** Whether an answer covers a date of service: it was asked for that date, or the payer's own dates in the answer include it. */
export function answerCovers(check, date) {
    if (check.service_date === date)
        return true;
    if (!check.service_date || check.service_date < date)
        return false;
    return Boolean(check.coverage_start && check.coverage_start <= date);
}
