import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/assets/style.css';
import { Palette } from '@/components/palette/palette';
import { TooltipProvider } from '@/components/ui/tooltip';
import '@/lib/test-hooks';

// A second press of the shortcut asks the open popup to close (the service worker sends this raw message). Any other
// message shape is ignored.
browser.runtime.onMessage.addListener((message: unknown) => {
  if (typeof message === 'object' && message !== null && (message as { diggitPopup?: unknown }).diggitPopup === 'close') window.close();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delay={400}>
      <Palette variant="popup" onClose={() => window.close()} />
    </TooltipProvider>
  </StrictMode>,
);
