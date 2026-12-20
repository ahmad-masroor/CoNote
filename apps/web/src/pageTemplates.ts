import { BlockTypeEnum, type Block } from '@conote/contracts';

export type PageTemplate = {
  id: string;
  name: string;
  description: string;
  blocks: { type: Block['type']; content: string; properties?: Block['properties'] }[];
};

export const PAGE_TEMPLATES: readonly PageTemplate[] = [
  {
    id: 'meeting-notes', name: 'Meeting notes', description: 'Capture decisions, discussion, and next steps.',
    blocks: [
      { type: 'heading_2', content: 'Attendees' }, { type: 'paragraph', content: 'Add names here.' },
      { type: 'heading_2', content: 'Agenda' }, { type: 'bullet_list', content: 'Add discussion topics.' },
      { type: 'heading_2', content: 'Decisions and next steps' }, { type: 'checklist', content: 'Add an owner and due date.' }
    ]
  },
  {
    id: 'study-notes', name: 'Study notes', description: 'Organize a topic into concepts and questions.',
    blocks: [
      { type: 'heading_2', content: 'Topic and source' }, { type: 'paragraph', content: 'What are you studying?' },
      { type: 'heading_2', content: 'Key concepts' }, { type: 'bullet_list', content: 'Add a concept and explain it.' },
      { type: 'heading_2', content: 'Questions to revisit' }, { type: 'paragraph', content: 'What is still unclear?' }
    ]
  },
  {
    id: 'project-plan', name: 'Project plan', description: 'Set an outcome, milestones, and risks.',
    blocks: [
      { type: 'heading_2', content: 'Outcome' }, { type: 'paragraph', content: 'Describe the result this project should deliver.' },
      { type: 'heading_2', content: 'Milestones' }, { type: 'numbered_list', content: 'Add a milestone.' },
      { type: 'heading_2', content: 'Risks and owners' }, { type: 'paragraph', content: 'Record a risk, owner, and next action.' }
    ]
  },
  {
    id: 'weekly-review', name: 'Weekly review', description: 'Review progress and choose the next focus.',
    blocks: [
      { type: 'heading_2', content: 'Wins this week' }, { type: 'bullet_list', content: 'What moved forward?' },
      { type: 'heading_2', content: 'Open loops' }, { type: 'checklist', content: 'Add something to resolve.' },
      { type: 'heading_2', content: 'Next week focus' }, { type: 'paragraph', content: 'Choose one useful priority.' }
    ]
  }
];

export function getPageTemplate(id: string): PageTemplate | undefined {
  return PAGE_TEMPLATES.find(template => template.id === id);
}

const savedKey = (userId: string, workspaceId: string) => `conote-templates:${userId}:${workspaceId}`;

type TemplateStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function readSavedPageTemplates(userId: string, workspaceId: string, storage: TemplateStorage = localStorage): PageTemplate[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(savedKey(userId, workspaceId)) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((template): template is PageTemplate => {
      if (!template || typeof template !== 'object') return false;
      const item = template as Partial<PageTemplate>;
      return typeof item.id === 'string' && typeof item.name === 'string' && typeof item.description === 'string'
        && Array.isArray(item.blocks) && item.blocks.every(block => block && typeof block.content === 'string'
          && BlockTypeEnum.safeParse(block.type).success);
    });
  } catch {
    return [];
  }
}

export function removeSavedPageTemplate(userId: string, workspaceId: string, id: string, storage: TemplateStorage = localStorage): void {
  const rest = readSavedPageTemplates(userId, workspaceId, storage).filter(item => item.id !== id);
  try { storage.setItem(savedKey(userId, workspaceId), JSON.stringify(rest)); } catch { /* It is offered for upload again next time. */ }
}

/** Attachments belong to the page they were uploaded to, so templates drop those blocks. */
export function toTemplateBlocks(blocks: Block[]): PageTemplate['blocks'] {
  return blocks
    .filter(block => !block.properties?.assetId)
    .map(({ type, content, properties }) => ({ type, content, properties }));
}
