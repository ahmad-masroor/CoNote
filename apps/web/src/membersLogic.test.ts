import { describe, expect, it } from 'vitest';
import { canChangeMemberRole, canRemoveMember, roleChoices } from './membersLogic';

describe('member management permissions', () => {
  it('matches owner and admin role limits and keeps owners immutable here', () => {
    expect(canChangeMemberRole('owner', 'member', 'owner-id', 'member-id', false)).toBe(true);
    expect(canChangeMemberRole('admin', 'guest', 'admin-id', 'guest-id', false)).toBe(true);
    expect(canChangeMemberRole('admin', 'admin', 'admin-id', 'peer-id', false)).toBe(false);
    expect(canChangeMemberRole('member', 'guest', 'member-id', 'guest-id', false)).toBe(false);
    expect(canChangeMemberRole('owner', 'owner', 'owner-id', 'owner-id', false)).toBe(false);
    expect(canChangeMemberRole('owner', 'guest', 'owner-id', 'guest-id', true)).toBe(false);
  });

  it('lets members leave but restricts removal of admins and owners', () => {
    expect(canRemoveMember('guest', 'guest', 'guest-id', 'guest-id', false)).toBe(true);
    expect(canRemoveMember('admin', 'member', 'admin-id', 'member-id', false)).toBe(true);
    expect(canRemoveMember('admin', 'admin', 'admin-id', 'peer-id', false)).toBe(false);
    expect(canRemoveMember('member', 'guest', 'member-id', 'guest-id', false)).toBe(false);
    expect(canRemoveMember('owner', 'owner', 'owner-id', 'owner-id', false)).toBe(false);
  });

  it('does not offer ownership transfer from the member list', () => {
    expect(roleChoices('owner')).toEqual(['admin', 'member', 'guest']);
    expect(roleChoices('admin')).toEqual(['member', 'guest']);
  });
});
