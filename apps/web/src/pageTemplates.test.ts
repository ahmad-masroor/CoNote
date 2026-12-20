import { describe, expect, it } from 'vitest';
import { getPageTemplate, PAGE_TEMPLATES, readSavedPageTemplates, removeSavedPageTemplate, toTemplateBlocks } from './pageTemplates';

describe('built-in page templates', () => {
  it('provides the four requested starter templates with useful block content', () => {
    expect(PAGE_TEMPLATES.map(template => template.id)).toEqual(['meeting-notes', 'study-notes', 'project-plan', 'weekly-review']);
    for (const template of PAGE_TEMPLATES) {
      expect(template.blocks.length).toBeGreaterThanOrEqual(5);
      expect(template.blocks.some(block => block.type.startsWith('heading'))).toBe(true);
    }
  });

  it('returns no template for an unknown identifier', () => {
    expect(getPageTemplate('custom')).toBeUndefined();
  });

  it('stores saved templates per user and workspace, and ignores malformed storage', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    const template = { id: 'saved-one', name: 'My page', description: 'Saved page.', blocks: [{ type: 'paragraph' as const, content: 'Hello', properties: {} }] };
    storage.setItem('conote-templates:user-a:workspace-a', JSON.stringify([template]));
    expect(readSavedPageTemplates('user-a', 'workspace-a', storage)).toEqual([template]);
    expect(readSavedPageTemplates('user-b', 'workspace-a', storage)).toEqual([]);
    expect(readSavedPageTemplates('user-a', 'workspace-b', storage)).toEqual([]);
    removeSavedPageTemplate('user-a', 'workspace-a', 'saved-one', storage);
    expect(readSavedPageTemplates('user-a', 'workspace-a', storage)).toEqual([]);
    storage.setItem('conote-templates:user-a:workspace-a', '{bad json');
    expect(readSavedPageTemplates('user-a', 'workspace-a', storage)).toEqual([]);
  });

  it('leaves page-bound attachments out of a template', () => {
    const block = (content: string, properties: object) => ({ type: 'paragraph' as const, content, properties });
    const blocks = [block('keep', {}), block('drop', { assetId: 'a'.repeat(24) })];
    expect(toTemplateBlocks(blocks as never).map(item => item.content)).toEqual(['keep']);
  });
});
