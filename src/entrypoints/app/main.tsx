import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/assets/style.css';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import '@/lib/test-hooks';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delay={400}>
      {/* One toast at a time, each gone after 4 s; the title is announced politely. */}
      <Toaster limit={1} timeout={4000}>
        <App />
      </Toaster>
    </TooltipProvider>
  </StrictMode>,
);
