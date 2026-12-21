import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ProjectorView } from './projector/ProjectorView';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Tempo root element is missing.');

const projectorMode = new URLSearchParams(window.location.search).has('projector');

createRoot(container).render(
  <StrictMode>{projectorMode ? <ProjectorView /> : <App />}</StrictMode>,
);

// The service worker is registered only in the web production build. Desktop
// builds load from file:// and never register a service worker.
if (!projectorMode && !__DESKTOP__ && import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    navigator.serviceWorker.register(swUrl).catch(() => {
      // Offline caching is an enhancement; the app still works without it.
    });
  });
}
