// What the card reader finds in the text of a card. Every card, person and number here is fictional.
import { afterAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { closeReader, readBarcode, readImage } from '../../src/modules/cards/ocr.js';
import { matchPayer, properName, readCard, readCin, readDate, readMbi, type OcrLine } from '../../src/modules/cards/read-card.js';
import { readAamva, readIdText } from '../../src/modules/cards/read-id.js';

const line = (text: string, confidence = 95): OcrLine => { let x = 0; return { words: text.split(' ').filter(Boolean).map((t) => { const w = { text: t, confidence, x0: x, x1: x + t.length * 10 }; x = w.x1 + 10; return w; }) }; };
const lines = (...rows: string[]) => rows.map((r) => line(r));
const payers = [{ id: 'p1', name: 'ZZTEST Coast Health Plan', short_name: 'Coast', type: 'medi_cal_mcp' }, { id: 'p2', name: 'ZZTEST Coast Health Plan Advantage', type: 'medicare_advantage' }, { id: 'p3', name: 'Medicare Part B', type: 'medicare_b' }];
const got = (r: ReturnType<typeof readCard>) => Object.fromEntries(r.suggestions.map((s) => [s.field, s.value]));

describe('numbers with a published shape', () => {
  it('reads a Medicare number and repairs one look-alike or doubled character', () => {
    expect(readMbi('1EG4-TE5-MK73')).toEqual({ value: '1EG4TE5MK73', exact: true });
    expect(readMbi('1EG4-TES-MK73')).toEqual({ value: '1EG4TE5MK73', exact: false });
    expect(readMbi('1EG4-TE55-MK73')).toEqual({ value: '1EG4TE5MK73', exact: false });
    expect(readMbi('12345')).toBeNull();
  });
  it('takes the CIN from the 14-character Medi-Cal card number', () => {
    expect(readCin('90000123A95021')).toEqual({ value: '90000123A', exact: true });
    expect(readCin('9O000I23A')).toEqual({ value: '90000123A', exact: false });
    expect(readCin('XHM90000123')).toBeNull();
  });
  it('reads dates and refuses impossible ones', () => {
    expect(readDate('01/05/26')).toBe('2026-01-05'); expect(readDate('03-01-1962')).toBe('1962-03-01'); expect(readDate('13/40/2026')).toBeNull(); expect(readDate('02/30/2026')).toBeNull();
  });
  it('writes names the usual way', () => { expect(properName("O'NEIL-RIVERA, ALMA Z")).toBe("Alma Z O'Neil-Rivera"); });
});

describe('cards', () => {
  it('reads a health plan card with values beside and under their labels', () => {
    const r = readCard({ front: lines('ZZTEST Coast Health Plan', 'Medi-Cal', 'Member Name: ALMA RIVERA', 'Member ID: 90000123A Group No.: SB-0042', 'Effective Date: 01/01/2026', 'PCP: Fictional Clinic'), back: lines('RxBIN: 004336', 'RX BIN: 004336 PCN: MCAIDADV RX GRP: RX5431') }, payers);
    expect(r.kind).toBe('plan'); expect(r.name).toBe('Alma Rivera');
    expect(got(r)).toMatchObject({ payer_id: 'p1', member_number_text: '90000123A', group_number: 'SB-0042', subscriber_name: 'Alma Rivera', effective_date: '2026-01-01', rx_bin: '004336', rx_pcn: 'MCAIDADV', rx_group: 'RX5431', plan_name: 'Medi-Cal' });
  });
  it('finds a value printed under its label, in that column', () => {
    const front: OcrLine[] = [
      { words: [{ text: 'Member', confidence: 95, x0: 0, x1: 60 }, { text: 'ID', confidence: 95, x0: 70, x1: 90 }, { text: 'Group', confidence: 95, x0: 400, x1: 450 }] },
      { words: [{ text: 'XHM900001', confidence: 60, x0: 0, x1: 90 }, { text: '77881', confidence: 95, x0: 400, x1: 450 }] },
    ];
    const r = readCard({ front }, payers);
    expect(got(r)).toMatchObject({ member_number_text: 'XHM900001', group_number: '77881' });
    expect(r.suggestions.find((s) => s.field === 'member_number_text')!.confidence).toBe('check');
    expect(r.suggestions.find((s) => s.field === 'group_number')!.confidence).toBe('high');
  });
  it('reads a state Medi-Cal card, leaves the payer open and does not take its issue date as a start date', () => {
    const r = readCard({ front: lines('State of California', 'Benefits Identification Card', 'ID No. 90000123A95021', 'ALMA RIVERA', '03 01 1962 Issue Date 01 21 26') }, payers);
    expect(r.kind).toBe('medi_cal'); expect(r.name).toBe('Alma Rivera'); expect(r.date_of_birth).toBe('1962-03-01');
    expect(got(r).member_number_text).toBe('90000123A'); expect(got(r).payer_id).toBeUndefined(); expect(got(r).effective_date).toBeUndefined();
  });
  it('reads a Medicare card with the Part B start date', () => {
    const r = readCard({ front: lines('MEDICARE HEALTH INSURANCE', 'Name/Nombre', 'ALMA Z RIVERA', 'Medicare Number/Número de Medicare', '1EG4-TE5-MK73', 'HOSPITAL (PART A) 03-01-2027', 'MEDICAL (PART B) 04-01-2027') }, payers);
    expect(r.kind).toBe('medicare'); expect(got(r)).toMatchObject({ payer_id: 'p3', member_number_text: '1EG4TE5MK73', effective_date: '2027-04-01', subscriber_name: 'Alma Z Rivera' });
  });
  it('finds nothing on a photo of something else', () => { const r = readCard({ front: lines('Lunch menu', 'Soup of the day') }, payers); expect(r.suggestions).toEqual([]); });
  it('takes the longest payer name', () => { expect(matchPayer('ZZTEST COAST HEALTH PLAN ADVANTAGE', payers)!.id).toBe('p2'); expect(matchPayer('Another plan', payers)).toBeNull(); });
});

const AAMVA = '@\n\x1e\rANSI 636014080102DL00410288ZC03290013DLDAQD9999999\nDCSRIVERA\nDDEN\nDACALMA\nDDFN\nDADZOE\nDBB03011962\nDBA03012030\nDAG100 FICTIONAL ST\nDAISANTA MARIA\nDAJCA\nDAK934540000  \n';
describe('ID cards', () => {
  it('reads the barcode fields', () => {
    const r = readAamva(AAMVA)!;
    expect(Object.fromEntries(r.suggestions.map((s) => [s.field, s.value]))).toEqual({ first_name: 'Alma', middle_name: 'Zoe', last_name: 'Rivera', date_of_birth: '1962-03-01', street: '100 Fictional St', city: 'Santa Maria', state: 'CA', zip: '93454' });
    expect(r.expires_on).toBe('2030-03-01');
    expect(readAamva('https://example.test')).toBeNull();
  });
  it('falls back to the printed front', () => {
    const r = readIdText(lines('DL D9999999', 'EXP 03/01/2030', 'LN RIVERA', 'FN ALMA ZOE', '100 FICTIONAL ST', 'SANTA MARIA, CA 93454', 'DOB 03/01/1962'));
    expect(Object.fromEntries(r.suggestions.map((s) => [s.field, s.value]))).toEqual({ first_name: 'Alma', middle_name: 'Zoe', last_name: 'Rivera', date_of_birth: '1962-03-01', street: '100 Fictional St', city: 'Santa Maria', state: 'CA', zip: '93454' });
    expect(r.suggestions.every((s) => s.confidence === 'check')).toBe(true);
  });
});

const picture = (rows: string[]) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1012" height="638"><rect width="100%" height="100%" fill="#eef3f8"/>${rows.map((r, i) => `<text x="50" y="${90 + i * 85}" font-family="Helvetica, Arial, sans-serif" font-size="38" fill="#111">${r}</text>`).join('')}</svg>`)).jpeg().toBuffer();
describe('photos', () => {
  afterAll(() => closeReader());
  it('reads a card photo, also when it is turned on its side', async () => {
    const card = await picture(['ZZTEST Coast Health Plan', 'Member Name: ALMA RIVERA', 'Member ID: 90000123A', 'Group: SB0042', 'Effective Date: 01/01/2026']);
    for (const photo of [card, await sharp(card).rotate(90).toBuffer()]) {
      const r = readCard({ front: (await readImage(photo)).lines }, payers);
      expect(got(r)).toMatchObject({ payer_id: 'p1', member_number_text: '90000123A', effective_date: '2026-01-01', subscriber_name: 'Alma Rivera' });
    }
  }, 60_000);
  it('reads the barcode on the back of an ID', async () => {
    const { writeBarcode } = await import('zxing-wasm/full');
    const made = await writeBarcode(AAMVA, { format: 'PDF417', scale: 4 }).catch(() => null);
    expect(made?.image).toBeTruthy();
    const flat = await sharp(Buffer.from(await made!.image!.arrayBuffer())).extend({ top: 60, bottom: 60, left: 60, right: 60, background: '#fff' }).jpeg().toBuffer();
    expect(readAamva((await readBarcode(flat))!)!.suggestions.find((s) => s.field === 'last_name')!.value).toBe('Rivera');
    expect(await readBarcode(await picture(['No barcode here']))).toBeNull();
  }, 60_000);
});
