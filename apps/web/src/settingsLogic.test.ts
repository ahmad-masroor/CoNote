import { describe, expect, it } from 'vitest';
import { canArchiveWorkspace, canEditWorkspaceSettings } from './settingsLogic';

describe('workspace settings permissions', () => {
  it('allows owners and admins to edit workspace details', () => {
    expect(canEditWorkspaceSettings('owner')).toBe(true);
    expect(canEditWorkspaceSettings('admin')).toBe(true);
    expect(canEditWorkspaceSettings('member')).toBe(false);
    expect(canEditWorkspaceSettings('guest')).toBe(false);
    expect(canEditWorkspaceSettings(undefined)).toBe(false);
  });

  it('allows only the owner to archive a workspace', () => {
    expect(canArchiveWorkspace('owner')).toBe(true);
    expect(canArchiveWorkspace('admin')).toBe(false);
    expect(canArchiveWorkspace('member')).toBe(false);
    expect(canArchiveWorkspace('guest')).toBe(false);
  });
});
