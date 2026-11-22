/**
 * Centralized Application State Store
 * Follows an observable pub/sub architecture to isolate state mutations from DOM rendering.
 */

class Store {
  constructor(initialState) {
    this._state = initialState;
    this._listeners = new Set();
  }

  getState() {
    return { ...this._state };
  }

  setState(partialState) {
    const prevState = this._state;
    this._state = {
      ...this._state,
      ...(typeof partialState === 'function' ? partialState(this._state) : partialState)
    };

    this._notify(this._state, prevState);
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _notify(nextState, prevState) {
    for (const listener of this._listeners) {
      try {
        listener(nextState, prevState);
      } catch (err) {
        console.error('Error in state subscriber:', err);
      }
    }
  }
}

export const appStore = new Store({
  user: null,
  activeWorkspaceId: 'ws-demo',
  activePageId: 'page-welcome',
  pageTitle: 'Welcome to CoNote',
  blocks: [],
  collaborators: [
    { id: 'u-1', name: 'Lead Dev', color: '#3b82f6', initials: 'ME' }
  ],
  connectionStatus: 'connecting',
  sidebarOpen: true
});
