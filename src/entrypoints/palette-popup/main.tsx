import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/assets/style.css';
import { Palette } from '@/components/palette/palette';
import { TooltipProvider } from '@/components/ui/tooltip';
import '@/lib/test-hooks';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delay={400}>
      <Palette variant="popup" onClose={() => window.close()} />
    </TooltipProvider>
  </StrictMode>,
);
