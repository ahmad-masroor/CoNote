import { describe, expect, it } from 'vitest';
import { getPageTemplate, PAGE_TEMPLATES } from './pageTemplates';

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
});
