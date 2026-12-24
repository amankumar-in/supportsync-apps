/** What is said under a required field left empty. A label that is a question cannot be followed by "is required". */
export const isRequired = (label: string) => (label.trim().endsWith('?') ? 'Answer this question.' : `${label} is required.`);
