import type { ComponentType, LazyExoticComponent, ReactNode } from 'react';

/** One console screen. `path` is relative to /console (for example "readiness" or "readiness/cells/:id"). */
export interface ConsoleRoute {
  path: string;
  element: LazyExoticComponent<ComponentType> | ComponentType;
  /** Present when the screen has a menu entry. */
  nav?: { label: string; icon?: ReactNode; group: 'sales' | 'agencies' | 'setup' | 'operations'; order?: number; key?: string };
  /** Operator key needed to open it (see OPERATOR_KEYS on the server). The menu entry is hidden without it. */
  requires?: string;
}

/** A tab an area adds to the agency screen (/console/agencies/:id). */
export interface AgencyTab { key: string; label: ReactNode; requires?: string; render: (agencyId: string) => ReactNode }
