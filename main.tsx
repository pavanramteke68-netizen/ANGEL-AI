import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

// Register service worker over HTTPS (or localhost) for PWA installability & Android TWA support
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const isSecure =
    window.isSecureContext ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  if (isSecure) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((registration) => {
          // Prompt an update check quietly on launch so users get latest fixes
          registration.update().catch(() => undefined);
        })
        .catch(() => {
          // Keep app fully usable even if browser/webview blocks service workers
        });
    });
  }
}
