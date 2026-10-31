import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/assets/style.css';
import { TooltipProvider } from '@/components/ui/tooltip';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delay={400}>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
