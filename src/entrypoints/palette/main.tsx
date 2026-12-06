import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/assets/style.css';
import { Palette } from '@/components/palette/palette';
import { TooltipProvider } from '@/components/ui/tooltip';
import { bgMsg } from '@/messaging/protocol';
import '@/lib/test-hooks';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delay={400}>
      <Palette variant="overlay" onClose={() => void bgMsg.sendMessage('palette.close').catch(() => undefined)} />
    </TooltipProvider>
  </StrictMode>,
);
