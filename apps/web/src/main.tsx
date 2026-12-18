import './lib/polyfills';
import '@fontsource-variable/inter';
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/wiki.css';
import './styles/database.css';
import './styles/comments.css';
import './styles/mentions.css';
import './styles/times.css';
import './styles/calendar.css';
import './styles/rooms.css';
import './styles/costs.css';
import './styles/snippets.css';
import './styles/setup.css';
import './styles/colors.css';
import './styles/tasks.css';
import './styles/ui.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyTheme, readTheme } from './lib/theme';
import { queryClient, router } from './router';

applyTheme(readTheme());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
