// An address kept as text, the way it stands on an envelope: street, unit when there is one, and "City, ST 12345" on the last line.
// So lists, search, exports and letters read it as it is, and the form still asks for each part.
export interface AddressParts { street: string; unit: string; city: string; state: string; zip: string }
const LAST = /^(.+), ([A-Z]{2}) (\d{5}(?:-\d{4})?)$/;
export function readAddress(text: string): AddressParts | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean); const end = LAST.exec((lines.at(-1) ?? '').replace(/, ([a-z]{2}) /i, (m) => m.toUpperCase()));
  return end && lines.length >= 2 && lines.length <= 3 ? { street: lines[0]!, unit: lines.length === 3 ? lines[1]! : '', city: end[1]!, state: end[2]!, zip: end[3]! } : null;
}
export const writeAddress = (a: AddressParts): string => [a.street.trim(), a.unit.trim(), `${a.city.trim()}, ${a.state.trim().toUpperCase()} ${a.zip.trim()}`].filter(Boolean).join('\n');
