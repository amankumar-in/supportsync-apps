import { installCrashHandlers } from './lib/crash';
import { keepChoicesOnTab } from './lib/multi-select-tab';
import { submitByKey } from './lib/submit-key';
import { watchTyping } from './lib/typing';
import { keepNames } from './ui/names';
import '@fontsource-variable/hanken-grotesk';
import 'antd/dist/reset.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/parts.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { fetchAuthPhotoEarly } from './pages/auth-photo';
import { ApiError } from './lib/api';
import { refreshOnChange } from './lib/refresh';
import { showChangesAtOnce } from './lib/at-once';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

refreshOnChange(queryClient); showChangesAtOnce(queryClient);
// The release, readable in the browser for support (document.documentElement.dataset.release).
document.documentElement.dataset.release = __RELEASE__;
installCrashHandlers();
fetchAuthPhotoEarly();
// Back never brings a page out of the browser's memory: after signing out there is nothing to go back to.
window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
watchTyping();
keepChoicesOnTab();
submitByKey();
keepNames();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
