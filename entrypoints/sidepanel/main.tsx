import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { SidePanelApp } from '../../src/components/SidePanelApp';

createRoot(document.getElementById('root')!).render(
  <div className="h-screen w-full overflow-hidden bg-[#0D0F12]">
    <SidePanelApp />
  </div>,
);
