import { generateOpaqueToken } from '../../lib/crypto.js';

export interface YjsTicketIdentity {
  userId: string;
  name: string;
  color: string;
}

export interface YjsTicketBinding {
  pageId: string;
  workspaceId: string;
  user: YjsTicketIdentity;
  sessionId?: string;
}

export interface YjsTicketIssueResult {
  ticket: string;
  expiresAt: string;
}

interface StoredTicket extends YjsTicketBinding {
  expiresAtMs: number;
}

export const DEFAULT_YJS_TICKET_TTL_MS = 30_000;
export const DEFAULT_YJS_TICKET_MAX_ENTRIES = 5000;

export class YjsTicketStore {
  private readonly tickets = new Map<string, StoredTicket>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: { ttlMs?: number; maxEntries?: number; now?: () => number } = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_YJS_TICKET_TTL_MS;
    this.maxEntries = options.maxEntries ?? DEFAULT_YJS_TICKET_MAX_ENTRIES;
    this.now = options.now ?? Date.now;
  }

  issue(binding: YjsTicketBinding): YjsTicketIssueResult {
    const now = this.now();
    this.pruneExpired(now);
    while (this.tickets.size >= this.maxEntries) {
      const oldest = this.tickets.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.tickets.delete(oldest);
    }

    const ticket = generateOpaqueToken(32);
    const expiresAtMs = now + this.ttlMs;
    this.tickets.set(ticket, { ...binding, expiresAtMs });
    return { ticket, expiresAt: new Date(expiresAtMs).toISOString() };
  }

  consume(ticket: string): YjsTicketBinding | null {
    const stored = this.tickets.get(ticket);
    if (!stored) return null;
    this.tickets.delete(ticket);
    if (stored.expiresAtMs <= this.now()) return null;
    const { expiresAtMs: _expiresAtMs, ...binding } = stored;
    return binding;
  }

  clear(): void {
    this.tickets.clear();
  }

  get size(): number {
    return this.tickets.size;
  }

  private pruneExpired(now: number): void {
    for (const [ticket, stored] of this.tickets) {
      if (stored.expiresAtMs <= now) {
        this.tickets.delete(ticket);
      }
    }
  }
}

export const yjsTicketStore = new YjsTicketStore();
