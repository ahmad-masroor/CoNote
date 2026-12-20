import { describe, expect, it } from 'vitest';
import { YjsTicketStore, type YjsTicketBinding } from './yjs-ticket.store.js';

const binding: YjsTicketBinding = {
  pageId: 'page-1',
  workspaceId: 'ws-1',
  user: { userId: 'u1', name: 'Alice', color: '#9f351f' }
};

describe('YjsTicketStore', () => {
  it('issues single-use tickets and rejects reuse', () => {
    const store = new YjsTicketStore({ now: () => 1000 });
    const { ticket, expiresAt } = store.issue(binding);
    expect(ticket.length).toBeGreaterThan(16);
    expect(expiresAt).toBe(new Date(1000 + 30_000).toISOString());
    expect(store.consume(ticket)).toEqual(binding);
    expect(store.consume(ticket)).toBeNull();
  });

  it('rejects expired tickets and prunes them on issue', () => {
    let now = 1000;
    const store = new YjsTicketStore({ ttlMs: 500, now: () => now });
    const { ticket } = store.issue(binding);
    now += 501;
    expect(store.consume(ticket)).toBeNull();
    expect(store.size).toBe(0);

    store.issue(binding);
    now += 501;
    store.issue(binding);
    expect(store.size).toBeLessThanOrEqual(2);
  });

  it('bounds stored tickets by maxEntries', () => {
    const store = new YjsTicketStore({ maxEntries: 2 });
    store.issue(binding);
    store.issue({ ...binding, pageId: 'page-2' });
    store.issue({ ...binding, pageId: 'page-3' });
    expect(store.size).toBe(2);
  });
});
