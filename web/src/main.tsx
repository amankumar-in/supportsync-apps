import './lib/who';
import { installCrashHandlers } from './lib/crash';
import { keepChoicesOnTab } from './lib/multi-select-tab';
import { submitByKey } from './lib/submit-key';
import { watchTyping } from './lib/typing';
import { keepNames } from './ui/names';
import '@fontsource-variable/hanken-grotesk';
import '@fontsource-variable/inter';
import 'antd/dist/reset.css';
import './styles/app.css';
import './styles/design.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { FINISH } from './theme';
import { fetchAuthPhotoEarly } from './pages/auth-photo';
import { ApiError } from './lib/api';
import { waitForServer } from './lib/connection';
import { refreshOnChange } from './lib/refresh';
import { BASE, comeBack } from './lib/sales-home';
import { showChangesAtOnce } from './lib/at-once';

/** Whether a failed question may be sent again by itself: only when no server answered (no connection, or the server is being replaced), never when it answered. */
const askAgain = (error: unknown): boolean => !(error instanceof ApiError) || error.status < 400 || (error.code === 'unavailable' && error.status !== 504);
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      // A page asks again by itself only when the server could not be reached or is being replaced. A question that was too slow or met a busy server (503, 504 and
      // the like) is not sent again: each copy of a slow question kept a connection and its memory, and the copies together stopped the server (2026-12-24).
      retry: (count, error) => count < 2 && askAgain(error),
    },
  },
});

refreshOnChange(queryClient); showChangesAtOnce(queryClient);
// The release, readable in the browser for support (document.documentElement.dataset.release).
document.documentElement.dataset.release = __RELEASE__;
// The finish of the whole app (theme.ts): its values and rules apply only under this mark.
if (FINISH !== 'plain') document.documentElement.dataset.finish = FINISH;
waitForServer(); installCrashHandlers();
fetchAuthPhotoEarly();
// Back never brings a page out of the browser's memory: after signing out there is nothing to go back to.
window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
watchTyping();
keepChoicesOnTab();
submitByKey();
keepNames();
if (!comeBack()) createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={BASE || undefined}>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
