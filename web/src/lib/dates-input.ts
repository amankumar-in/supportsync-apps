// The ways a person may type a date. The first is how it is shown; the rest are accepted and rewritten to it.
export const DATE_FORMATS = ['MM/DD/YYYY', 'M/D/YYYY', 'MM/DD/YY', 'M/D/YY', 'MM-DD-YYYY', 'M-D-YYYY', 'MMDDYYYY', 'YYYY-MM-DD', 'MMM D, YYYY', 'MMMM D, YYYY'];
/** The same list for a picker that shows its date another way. */
export const dateFormats = (shown: string): string[] => [shown, ...DATE_FORMATS.filter((f) => f !== shown)];
export const DATETIME_FORMATS = ['MMM D, YYYY h:mm A', ...DATE_FORMATS.flatMap((d) => [`${d} h:mm A`, `${d} h:mm a`, `${d} H:mm`])];
