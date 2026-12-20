// In development the API is reached through the Vite proxy (same origin). In production the API has its own address.
export const API_URL: string = import.meta.env.VITE_API_URL ?? '';
