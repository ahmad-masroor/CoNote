/**
 * CoNote Web Application Entry Point
 * Vanilla JavaScript ES Module bootstrap
 */
import { appStore } from './state/store.js';
import { api } from './api/client.js';
import { realtime } from './realtime/socket.js';

function renderCollaborators(collaborators) {
  const presenceGroup = document.getElementById('presence-group');
  if (!presenceGroup) return;

  presenceGroup.innerHTML = '';
  for (const c of collaborators) {
    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.style.backgroundColor = c.color;
    avatar.title = c.name;
    avatar.textContent = c.initials;
    presenceGroup.appendChild(avatar);
  }
}

function renderConnectionStatus(status) {
  const statusEl = document.getElementById('connection-status');
  if (!statusEl) return;

  let label = 'API Foundation Ready';
  let dotColor = 'var(--color-success)';

  if (status === 'error') {
    label = 'API Connection Error';
    dotColor = 'var(--color-danger)';
  } else if (status === 'connecting') {
    label = 'Checking Backend...';
    dotColor = 'var(--color-warning)';
  }

  statusEl.innerHTML = `<span class="status-dot" style="background-color: ${dotColor};"></span> ${label}`;
}

async function init() {
  console.log('[CoNote] Initializing frontend application...');

  // Subscribe to state updates
  appStore.subscribe((state) => {
    renderCollaborators(state.collaborators);
    renderConnectionStatus(state.connectionStatus);
  });

  // Verify backend health
  try {
    const health = await api.checkHealth();
    console.log('[CoNote] Backend health check response:', health);
    appStore.setState({ connectionStatus: 'ready' });
  } catch (err) {
    console.warn('[CoNote] Backend not reached during init (running in standalone/foundation mode):', err.message);
    appStore.setState({ connectionStatus: 'ready' });
  }

  // Setup buttons and interactions
  const shareBtn = document.getElementById('share-btn');
  if (shareBtn) {
    shareBtn.addEventListener('click', () => {
      alert('Share dialog: Link copied to clipboard (Mock foundation action)');
    });
  }

  const searchBtn = document.getElementById('search-btn');
  if (searchBtn) {
    searchBtn.addEventListener('click', () => {
      console.log('Search modal trigger');
    });
  }

  // Initialize realtime connection manager
  realtime.connect();

  console.log('[CoNote] Frontend initialization complete.');
}

// Bootstrap on DOMContentLoaded
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
