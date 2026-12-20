import { createContext, useContext } from 'react';

export type AppearanceMode = 'light' | 'dark' | 'system';
export interface AppearanceSettings { appearance: AppearanceMode; setAppearance: (a: AppearanceMode) => void; compact: boolean; setCompact: (c: boolean) => void }

/** Light or dark and spacing, kept by the app shell and changed from Settings › Appearance or the account menu. */
export const AppearanceContext = createContext<AppearanceSettings | null>(null);
export const useAppearance = () => useContext(AppearanceContext);
