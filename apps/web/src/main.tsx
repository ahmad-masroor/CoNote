import { createRoot } from 'react-dom/client';
import App from './App';
import { initializeTheme } from './theme';
import '@fontsource/archivo/latin-400.css';
import '@fontsource/archivo/latin-600.css';
import '@fontsource/archivo/latin-800.css';
import '@fontsource/newsreader/latin-500.css';
import '@fontsource/newsreader/latin-600.css';
import '@fontsource/newsreader/latin-500-italic.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import './styles.css';
initializeTheme();
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => { void navigator.serviceWorker.register('/service-worker.js').catch(() => undefined); });
}
createRoot(document.getElementById('root')!).render(<App />);
