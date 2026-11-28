import type { UserPresence } from '@conote/contracts';

interface SocketPresenceEntry extends UserPresence {
  socketId: string;
}

export class PresenceStore {
  private readonly pages = new Map<string, Map<string, SocketPresenceEntry>>();

  joinPage(
    pageId: string,
    socketId: string,
    user: { userId: string; name: string; color: string }
  ): { users: UserPresence[]; isFirstSocketForUser: boolean; presence: UserPresence } {
    let pageSockets = this.pages.get(pageId);
    if (!pageSockets) {
      pageSockets = new Map<string, SocketPresenceEntry>();
      this.pages.set(pageId, pageSockets);
    }

    let alreadyPresent = false;
    for (const entry of pageSockets.values()) {
      if (entry.userId === user.userId && entry.socketId !== socketId) {
        alreadyPresent = true;
        break;
      }
    }

    const entry: SocketPresenceEntry = {
      socketId,
      userId: user.userId,
      name: user.name,
      color: user.color,
      activeBlockId: null,
      cursorOffset: null,
      lastSeenAt: new Date().toISOString()
    };
    pageSockets.set(socketId, entry);

    return {
      users: this.listPageUsers(pageId),
      isFirstSocketForUser: !alreadyPresent,
      presence: this.toPublicPresence(entry)
    };
  }

  leavePage(
    pageId: string,
    socketId: string
  ): { userId: string; wasLastSocketForUser: boolean } | null {
    const pageSockets = this.pages.get(pageId);
    if (!pageSockets) return null;

    const existing = pageSockets.get(socketId);
    if (!existing) return null;

    pageSockets.delete(socketId);

    let hasAnotherSocket = false;
    for (const entry of pageSockets.values()) {
      if (entry.userId === existing.userId) {
        hasAnotherSocket = true;
        break;
      }
    }

    if (pageSockets.size === 0) {
      this.pages.delete(pageId);
    }

    return {
      userId: existing.userId,
      wasLastSocketForUser: !hasAnotherSocket
    };
  }

  updateCursor(
    pageId: string,
    socketId: string,
    activeBlockId: string | null,
    cursorOffset: number | null
  ): void {
    const entry = this.pages.get(pageId)?.get(socketId);
    if (!entry) return;

    entry.activeBlockId = activeBlockId;
    entry.cursorOffset = cursorOffset;
    entry.lastSeenAt = new Date().toISOString();
  }

  removeSocketFromAllPages(
    socketId: string
  ): Array<{ pageId: string; userId: string; wasLastSocketForUser: boolean }> {
    const removed: Array<{ pageId: string; userId: string; wasLastSocketForUser: boolean }> = [];
    for (const pageId of [...this.pages.keys()]) {
      const result = this.leavePage(pageId, socketId);
      if (result) {
        removed.push({ pageId, ...result });
      }
    }
    return removed;
  }

  listPageUsers(pageId: string): UserPresence[] {
    const pageSockets = this.pages.get(pageId);
    if (!pageSockets) return [];

    const byUser = new Map<string, UserPresence>();
    for (const entry of pageSockets.values()) {
      byUser.set(entry.userId, this.toPublicPresence(entry));
    }
    return [...byUser.values()];
  }

  clear(): void {
    this.pages.clear();
  }

  private toPublicPresence(entry: SocketPresenceEntry): UserPresence {
    return {
      userId: entry.userId,
      name: entry.name,
      color: entry.color,
      activeBlockId: entry.activeBlockId ?? null,
      cursorOffset: entry.cursorOffset ?? null,
      lastSeenAt: entry.lastSeenAt
    };
  }
}
