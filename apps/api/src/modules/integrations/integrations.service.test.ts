import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@conote/contracts';

const recordId = new Types.ObjectId();
const pageId = new Types.ObjectId();
const workspaceId = new Types.ObjectId();
const userId = new Types.ObjectId();

const mocks = vi.hoisted(() => ({
  recordFindOne: vi.fn(),
  findPageById: vi.fn(),
  blockFind: vi.fn()
}));

vi.mock('../pages/pages.model.js', () => ({
  PageModel: {
    findById: (id: string) => ({
      lean: () => ({
        exec: () => mocks.findPageById(id)
      })
    })
  },
  toPageDto: (page: unknown) => page
}));

vi.mock('../pages/pages.service.js', () => ({
  createPage: vi.fn()
}));

vi.mock('./chatImportRecord.model.js', () => ({
  ChatImportRecordModel: {
    findOne: () => ({
      lean: () => ({
        exec: () => mocks.recordFindOne()
      })
    }),
    findByIdAndUpdate: vi.fn(),
    create: vi.fn()
  },
  toChatIntegrationRecordDto: (record: unknown) => record
}));

vi.mock('../blocks/blocks.model.js', () => ({
  BlockModel: {
    find: () => {
      const query = {
        sort: () => query,
        lean: () => query,
        exec: () => mocks.blockFind()
      };
      return query;
    }
  },
  toBlockDto: (block: unknown) => block
}));

vi.mock('../permissions/permissions.service.js', () => ({
  assertWorkspaceAccess: vi.fn()
}));

vi.mock('../realtime/realtime.broadcaster.js', () => ({
  getRealtimeBroadcaster: () => ({ emitBlockApplied: vi.fn() })
}));

vi.mock('../workspaces/workspaces.model.js', () => ({
  WorkspaceMembershipModel: {
    find: () => ({
      lean: () => ({
        exec: async () => [{ workspaceId, userId, role: 'member' }]
      })
    })
  },
  WorkspaceModel: {
    find: () => {
      const query = {
        sort: () => query,
        lean: () => query,
        exec: async () => [{ _id: workspaceId, name: 'Test Workspace' }]
      };
      return query;
    }
  }
}));

import { importChatIntoWorkspace } from './integrations.service.js';

function payloadHash(messages: ChatMessage[]): string {
  return createHash('sha256')
    .update(messages.map((message) => `${message.id}|${message.role}|${message.markdown}`).join('\n'))
    .digest('hex');
}

const messages: ChatMessage[] = [{ id: 'msg-1', role: 'user', markdown: 'Hello there' }];

describe('importChatIntoWorkspace replay lookups', () => {
  beforeEach(() => {
    mocks.recordFindOne.mockReset();
    mocks.findPageById.mockReset();
    mocks.blockFind.mockReset();
    mocks.blockFind.mockResolvedValue([]);
    mocks.findPageById.mockImplementation(async (id: string | Types.ObjectId) =>
      String(id) === String(pageId)
        ? { _id: pageId, workspaceId, title: 'Imported chat' }
        : null
    );
  });

  it('loads the imported page by record.pageId on an exact replay', async () => {
    mocks.recordFindOne.mockResolvedValue({
      _id: recordId,
      userId,
      source: 'chatgpt',
      externalChatId: 'chat-1',
      pageId,
      workspaceId,
      blocksCreated: 2,
      payloadHash: payloadHash(messages),
      capturedAt: new Date(),
      processedMessageIds: ['msg-1']
    });

    const result = await importChatIntoWorkspace(String(userId), {
      source: 'chatgpt',
      externalChatId: 'chat-1',
      title: 'Imported chat',
      messages
    });

    expect(String(mocks.findPageById.mock.calls[0]?.[0])).toBe(String(pageId));
    expect(String(mocks.findPageById.mock.calls[0]?.[0])).not.toBe(String(recordId));
    expect(result.page.id).toBe(String(pageId));
    expect(result.importRecord.upserted).toBe(false);
    expect(result.importRecord.blocksCreated).toBe(2);
  });

  it('loads the imported page by record.pageId when an updated payload has no new messages', async () => {
    const changedMessage: ChatMessage = { id: 'msg-1', role: 'user', markdown: 'Edited text' };
    mocks.recordFindOne.mockResolvedValue({
      _id: recordId,
      userId,
      source: 'chatgpt',
      externalChatId: 'chat-1',
      pageId,
      workspaceId,
      blocksCreated: 2,
      payloadHash: payloadHash(messages),
      capturedAt: new Date(),
      processedMessageIds: ['msg-1']
    });

    const result = await importChatIntoWorkspace(String(userId), {
      source: 'chatgpt',
      externalChatId: 'chat-1',
      title: 'Imported chat',
      messages: [changedMessage]
    });

    expect(String(mocks.findPageById.mock.calls[0]?.[0])).toBe(String(pageId));
    expect(String(mocks.findPageById.mock.calls[0]?.[0])).not.toBe(String(recordId));
    expect(result.page.id).toBe(String(pageId));
    expect(result.blocks).toEqual([]);
    expect(result.blocksCreated).toBe(0);
    expect(result.importRecord.upserted).toBe(false);
  });
});
