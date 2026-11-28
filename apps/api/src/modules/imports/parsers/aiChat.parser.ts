import { AppError } from '../../../middleware/errorHandler.js';
import type { AiImportSource } from '../imports.schema.js';
import { parseMarkdownToBlocks, type ParsedBlockDraft } from './markdown.parser.js';
import { sanitizeImportedText } from './sanitize.js';

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractTextContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return item;
        if (isRecord(item) && typeof item.text === 'string') return item.text;
        return '';
      })
      .filter((s) => s.length > 0)
      .join('\n');
  }
  if (isRecord(value)) {
    if (Array.isArray(value.parts)) return extractTextContent(value.parts);
    if (typeof value.text === 'string') return value.text;
    if (typeof value.content === 'string') return value.content;
  }
  return '';
}

function parseChatGptConversation(convo: Record<string, unknown>): ChatTurn[] {
  const turns: ChatTurn[] = [];

  if (isRecord(convo.mapping)) {
    const nodes = Object.values(convo.mapping).filter(isRecord);
    const orderedMessages: Array<{ createTime: number; role: string; text: string }> = [];

    for (const node of nodes) {
      if (!isRecord(node.message)) continue;
      const msg = node.message;
      const author = isRecord(msg.author) ? msg.author : {};
      const role = typeof author.role === 'string' ? author.role.toLowerCase() : '';
      if (role !== 'user' && role !== 'assistant') continue;
      const text = extractTextContent(msg.content).trim();
      if (!text) continue;
      orderedMessages.push({
        createTime: typeof msg.create_time === 'number' ? msg.create_time : Number.MAX_SAFE_INTEGER,
        role,
        text
      });
    }

    orderedMessages.sort((a, b) => a.createTime - b.createTime);
    for (const msg of orderedMessages) {
      turns.push({ role: msg.role === 'user' ? 'user' : 'assistant', text: msg.text });
    }
    return turns;
  }

  if (Array.isArray(convo.messages)) {
    for (const item of convo.messages) {
      if (!isRecord(item)) continue;
      const rawRole =
        (isRecord(item.author) && typeof item.author.role === 'string' && item.author.role) ||
        (typeof item.role === 'string' ? item.role : '');
      const role = rawRole.toLowerCase();
      if (role !== 'user' && role !== 'assistant') continue;
      const text = extractTextContent(item.content).trim();
      if (text) {
        turns.push({ role: role === 'user' ? 'user' : 'assistant', text });
      }
    }
  }

  return turns;
}

function parseClaudePayload(raw: unknown): ChatTurn[] {
  const convos = Array.isArray(raw) ? raw.filter(isRecord) : isRecord(raw) ? [raw] : [];
  const turns: ChatTurn[] = [];

  for (const convo of convos) {
    const list = Array.isArray(convo.chat_messages)
      ? convo.chat_messages
      : Array.isArray(convo.messages)
        ? convo.messages
        : [];
    for (const msg of list) {
      if (!isRecord(msg)) continue;
      const sender =
        typeof msg.sender === 'string'
          ? msg.sender.toLowerCase()
          : typeof msg.role === 'string'
            ? msg.role.toLowerCase()
            : '';
      if (sender !== 'human' && sender !== 'user' && sender !== 'assistant') continue;
      const text = (
        typeof msg.text === 'string' && msg.text.trim().length > 0
          ? msg.text
          : extractTextContent(msg.content)
      ).trim();
      if (text) {
        turns.push({
          role: sender === 'human' || sender === 'user' ? 'user' : 'assistant',
          text
        });
      }
    }
  }

  return turns;
}

function parseGeminiPayload(raw: unknown): ChatTurn[] {
  const convos = Array.isArray(raw) ? raw.filter(isRecord) : isRecord(raw) ? [raw] : [];
  const turns: ChatTurn[] = [];

  for (const convo of convos) {
    const list = Array.isArray(convo.contents)
      ? convo.contents
      : Array.isArray(convo.turns)
        ? convo.turns
        : Array.isArray(convo.messages)
          ? convo.messages
          : Array.isArray(convo.candidates)
            ? convo.candidates.map((c) => (isRecord(c) && isRecord(c.content) ? c.content : c))
            : [];

    for (const item of list) {
      if (!isRecord(item)) continue;
      const role = typeof item.role === 'string' ? item.role.toLowerCase() : 'model';
      if (role !== 'user' && role !== 'model' && role !== 'assistant') continue;
      const text = (
        extractTextContent(item.parts) ||
        extractTextContent(item.content) ||
        (typeof item.text === 'string' ? item.text : '')
      ).trim();
      if (text) {
        turns.push({ role: role === 'user' ? 'user' : 'assistant', text });
      }
    }
  }

  return turns;
}

function detectSourceType(raw: unknown): AiImportSource | null {
  const sample = Array.isArray(raw) ? raw[0] : raw;
  if (!isRecord(sample)) return null;

  if (isRecord(sample.mapping)) return 'chatgpt';
  if (Array.isArray(sample.chat_messages)) return 'claude';
  if (Array.isArray(sample.contents) || Array.isArray(sample.turns) || Array.isArray(sample.candidates)) {
    return 'gemini';
  }
  if (Array.isArray(sample.messages)) {
    const firstMsg = sample.messages.find(isRecord);
    if (firstMsg) {
      if (isRecord(firstMsg.author)) return 'chatgpt';
      if (typeof firstMsg.sender === 'string') return 'claude';
      if (Array.isArray(firstMsg.parts) || firstMsg.role === 'model') return 'gemini';
      if (typeof firstMsg.role === 'string') return 'chatgpt';
    }
  }
  return null;
}

export function parseAiChatToBlocks(
  raw: unknown,
  explicitSource?: AiImportSource
): { sourceType: AiImportSource; blocks: ParsedBlockDraft[] } {
  const sourceType = explicitSource ?? detectSourceType(raw);
  if (!sourceType) {
    throw new AppError(
      'Unable to recognize AI chat export format (expected ChatGPT, Claude, or Gemini export JSON)',
      400,
      'INVALID_IMPORT_FORMAT'
    );
  }

  let turns: ChatTurn[] = [];
  if (sourceType === 'chatgpt') {
    const convos = Array.isArray(raw) ? raw.filter(isRecord) : isRecord(raw) ? [raw] : [];
    for (const convo of convos) {
      turns.push(...parseChatGptConversation(convo));
    }
  } else if (sourceType === 'claude') {
    turns = parseClaudePayload(raw);
  } else {
    turns = parseGeminiPayload(raw);
  }

  if (turns.length === 0) {
    throw new AppError(
      `No valid conversation messages found for ${sourceType} export`,
      400,
      'INVALID_IMPORT_FORMAT'
    );
  }

  const blocks: ParsedBlockDraft[] = [];
  for (const turn of turns) {
    if (turn.role === 'user') {
      const sanitized = sanitizeImportedText(turn.text);
      if (sanitized.length > 0) {
        blocks.push({
          type: 'callout',
          content: sanitized,
          properties: { calloutType: 'info' }
        });
      }
    } else {
      blocks.push(...parseMarkdownToBlocks(turn.text));
    }
  }

  if (blocks.length === 0) {
    throw new AppError('Imported chat produced no content blocks', 400, 'INVALID_IMPORT_FORMAT');
  }

  return { sourceType, blocks };
}
