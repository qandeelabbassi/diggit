import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/assets/style.css';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import KitchenSink from './KitchenSink';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delay={400}>
      <Toaster limit={1} timeout={4000}>
        <KitchenSink />
      </Toaster>
    </TooltipProvider>
  </StrictMode>,
);
