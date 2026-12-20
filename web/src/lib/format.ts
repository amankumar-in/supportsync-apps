import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import customParseFormat from 'dayjs/plugin/customParseFormat';

dayjs.extend(relativeTime);
dayjs.extend(customParseFormat);

export const formatDate = (value: unknown) => (value ? dayjs(String(value).slice(0, 10)).format('MMM D, YYYY') : '');
export const formatDateTime = (value: unknown) => (value ? dayjs(String(value)).format('MMM D, YYYY h:mm A') : '');
export const formatTime = (value: unknown) => (value ? dayjs(String(value), 'HH:mm').format('h:mm A') : '');
export const fromNow = (value: unknown) => (value ? dayjs(String(value)).fromNow() : '');
export const formatMoney = (value: unknown) => (value === null || value === undefined || value === '' ? '' : Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
export const formatNumber = (value: unknown) => (value === null || value === undefined || value === '' ? '' : Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 }));
export function formatPhone(value: unknown): string {
  const digits = String(value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : String(value ?? '');
}
export function ageFrom(dob: unknown): number | null {
  if (!dob) return null;
  return dayjs().diff(dayjs(String(dob).slice(0, 10)), 'year');
}
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
