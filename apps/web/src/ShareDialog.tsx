import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  PageAccessMember,
  PageAccessResponse,
  ShareLink,
  UserSummary,
  Workspace,
  WorkspaceMember
} from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api } from './api';
import { Skeleton, useToast } from './appShell';
import { Dialog, Icon } from './workspaceUI';
import './sharing.css';

export interface ShareDialogProps {
  pageId: string;
  pageTitle: string;
  workspace: Workspace;
  user: UserSummary;
  socket: Socket;
  open: boolean;
  onClose: () => void;
}

function shareUrl(token: string): string {
  return `${location.origin}${location.pathname}#/s/${token}`;
}

export default function ShareDialog({
  pageId,
  pageTitle,
  workspace,
  user,
  socket,
  open,
  onClose
}: ShareDialogProps) {
  const notify = useToast();
  const canManage = workspace.role === 'owner' || workspace.role === 'admin';
  const [access, setAccess] = useState<PageAccessResponse | null>(null);
  const [members, setMembers] = useState<PageAccessMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [linkMode, setLinkMode] = useState<'public' | 'members'>('public');
  const [useExpiry, setUseExpiry] = useState(false);
  const [expiresAt, setExpiresAt] = useState('');
  const [creating, setCreating] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'guest'>('member');
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      if (canManage) {
        const result = await api.get<PageAccessResponse>(`/pages/${pageId}/access`);
        setAccess(result);
        setMembers(result.members);
      } else {
        const list = await api.list<WorkspaceMember>(`/workspaces/${workspace.id}/members`);
        setAccess(null);
        setMembers(
          list.flatMap((member) =>
            member.user
              ? [
                  {
                    userId: member.user.id,
                    fullName: member.user.fullName,
                    email: member.user.email,
                    avatarUrl: member.user.avatarUrl ?? null,
                    color: member.user.color,
                    role: member.role
                  }
                ]
              : []
          )
        );
      }
    } catch (error) {
      setLoadError((error as Error).message || 'Could not load page access.');
    } finally {
      setLoading(false);
    }
  }, [canManage, pageId, workspace.id]);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onShareLinks = (event: { pageId?: string }) => {
      if (event.pageId === pageId) void load();
    };
    const onMembers = (event: { workspaceId?: string }) => {
      if (!event.workspaceId || event.workspaceId === workspace.id) void load();
    };
    const onConnect = () => {
      void load();
    };
    socket.on('server:share_links_updated', onShareLinks);
    socket.on('server:workspace_member_added', onMembers);
    socket.on('server:workspace_member_updated', onMembers);
    socket.on('server:workspace_member_removed', onMembers);
    socket.on('connect', onConnect);
    return () => {
      socket.off('server:share_links_updated', onShareLinks);
      socket.off('server:workspace_member_added', onMembers);
      socket.off('server:workspace_member_updated', onMembers);
      socket.off('server:workspace_member_removed', onMembers);
      socket.off('connect', onConnect);
    };
  }, [open, socket, pageId, workspace.id, load]);

  const activeLinks = useMemo(() => access?.shareLinks ?? [], [access]);

  async function createLink() {
    if (!canManage || creating) return;
    setFeedback(null);
    let isoExpiry: string | undefined;
    if (useExpiry) {
      if (!expiresAt) {
        setFeedback({ error: true, text: 'Choose an expiry date or turn off link expiry.' });
        return;
      }
      const date = new Date(expiresAt);
      if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
        setFeedback({ error: true, text: 'Expiry must be a future date and time.' });
        return;
      }
      isoExpiry = date.toISOString();
    }
    setCreating(true);
    try {
      await api.post<ShareLink>(`/pages/${pageId}/share-links`, {
        permission: 'view',
        isPublic: linkMode === 'public',
        ...(isoExpiry ? { expiresAt: isoExpiry } : {})
      });
      setExpiresAt('');
      setUseExpiry(false);
      setFeedback({
        error: false,
        text:
          linkMode === 'public'
            ? 'Public read-only link created.'
            : 'Workspace-members-only link created.'
      });
      await load();
    } catch (error) {
      setFeedback({ error: true, text: (error as Error).message || 'Could not create a share link.' });
    } finally {
      setCreating(false);
    }
  }

  async function copyLink(token: string) {
    const url = shareUrl(token);
    try {
      await navigator.clipboard.writeText(url);
      notify('Share link copied.');
    } catch {
      window.prompt('Copy this share link:', url);
    }
  }

  async function revokeLink(link: ShareLink) {
    if (!canManage) return;
    if (!window.confirm('Revoke this share link? Anyone using it will lose access immediately.')) return;
    setFeedback(null);
    try {
      await api.del(`/share-links/${link.id}`);
      setFeedback({ error: false, text: 'Share link revoked.' });
      await load();
    } catch (error) {
      setFeedback({ error: true, text: (error as Error).message || 'Could not revoke the link.' });
    }
  }

  async function inviteMember() {
    if (!canManage || inviting || !inviteEmail.trim()) return;
    setFeedback(null);
    setInviting(true);
    try {
      const member = await api.post<WorkspaceMember>(`/workspaces/${workspace.id}/members`, {
        email: inviteEmail.trim(),
        role: inviteRole
      });
      setInviteEmail('');
      setFeedback({
        error: false,
        text: `Added ${member.user?.fullName || inviteEmail.trim()} as ${inviteRole}.`
      });
      await load();
    } catch (error) {
      const code = (error as { code?: string }).code;
      const text =
        code === 'USER_NOT_FOUND'
          ? 'No CoNote account has that email. Ask them to register first.'
          : code === 'MEMBER_ALREADY_EXISTS'
            ? 'That person is already a workspace member.'
            : code === 'RATE_LIMIT_EXCEEDED'
              ? 'Too many invite attempts. Wait a few minutes and try again.'
              : code === 'INSUFFICIENT_PERMISSIONS'
                ? 'You do not have permission to add members with that role.'
                : (error as Error).message || 'Could not add the member.';
      setFeedback({ error: true, text });
    } finally {
      setInviting(false);
    }
  }

  return (
    <Dialog className="share-dialog" open={open} onDismiss={onClose} aria-labelledby="share-heading">
      <div className="share-head">
        <div>
          <p className="eyebrow">Page sharing</p>
          <h2 id="share-heading">Share “{pageTitle}”</h2>
        </div>
        <button type="button" className="icon-button" data-dialog-focus aria-label="Close sharing dialog" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>

      <div className="share-body">
        {feedback && (
          <p className={feedback.error ? 'err' : 'share-ok'} role={feedback.error ? 'alert' : 'status'}>
            {feedback.text}
          </p>
        )}
        {!canManage && (
          <p className="share-note">
            Only workspace owners and admins can invite members or manage share links. You can see who has access below.
          </p>
        )}
        {loadError && (
          <div className="share-error" role="alert">
            <p>{loadError}</p>
            <button type="button" className="btn ghost small" onClick={() => void load()}>
              Retry
            </button>
          </div>
        )}

        {loading && !members.length ? (
          <Skeleton label="Loading sharing settings..." lines={4} />
        ) : (
          <>
            <section className="share-section" aria-labelledby="share-links-heading">
              <h3 id="share-links-heading">Share links</h3>
              <p className="share-hint">
                Links open pages read-only. Choose public read-only or workspace members only. Reserved `comment`/`edit` values are ignored by the server.
              </p>
              {canManage ? (
                <form
                  className="share-link-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void createLink();
                  }}
                >
                  <label>
                    Access mode
                    <select
                      value={linkMode}
                      onChange={(event) => setLinkMode(event.target.value === 'members' ? 'members' : 'public')}
                    >
                      <option value="public">Public read-only — anyone with the link</option>
                      <option value="members">Workspace members only — sign-in required</option>
                    </select>
                  </label>
                  <label className="share-expiry-toggle">
                    <input
                      type="checkbox"
                      checked={useExpiry}
                      onChange={(event) => setUseExpiry(event.target.checked)}
                    />
                    Link expires
                  </label>
                  {useExpiry && (
                    <label>
                      Expiry date and time
                      <input
                        type="datetime-local"
                        value={expiresAt}
                        onChange={(event) => setExpiresAt(event.target.value)}
                      />
                    </label>
                  )}
                  <button type="submit" className="btn dark" disabled={creating}>
                    {creating ? 'Creating…' : 'Create link'}
                  </button>
                </form>
              ) : (
                <p className="share-hint">Share link management is available to workspace owners and admins.</p>
              )}

              {canManage &&
                (activeLinks.length === 0 ? (
                  <p className="dim share-small">No active share links.</p>
                ) : (
                  <ul className="share-link-list">
                    {activeLinks.map((link) => (
                      <li key={link.id}>
                        <div className="share-link-main">
                          <b>{link.isPublic ? 'Public read-only' : 'Workspace members only'}</b>
                          <code className="share-url">{shareUrl(link.token)}</code>
                          <span className="dim share-small">
                            {link.expiresAt
                              ? `Expires ${new Date(link.expiresAt).toLocaleString()}`
                              : 'Never expires'}
                            {' · '}
                            permission field: {link.permission} (reserved, ignored)
                          </span>
                        </div>
                        <div className="share-link-actions">
                          <button type="button" className="btn ghost small" onClick={() => void copyLink(link.token)}>
                            Copy link
                          </button>
                          <button type="button" className="btn ghost small danger" onClick={() => void revokeLink(link)}>
                            Revoke
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ))}
            </section>

            <section className="share-section" aria-labelledby="share-members-heading">
              <h3 id="share-members-heading">Who has access</h3>
              <p className="share-hint">
                {canManage
                  ? 'Workspace members with access to this page, plus the active links above.'
                  : 'Workspace members with access to pages in this workspace.'}
              </p>
              {members.length === 0 ? (
                <p className="dim share-small">No workspace members found.</p>
              ) : (
                <ul className="share-member-list">
                  {members.map((member) => (
                    <li key={member.userId}>
                      <span className="share-av" aria-hidden="true" style={{ borderColor: member.color }}>
                        {member.fullName.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="share-member-text">
                        <b>
                          {member.fullName}
                          {member.userId === user.id ? ' (you)' : ''}
                        </b>
                        <small>{member.email}</small>
                      </span>
                      <span className="share-role">{member.role}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {canManage && (
              <section className="share-section" aria-labelledby="share-invite-heading">
                <h3 id="share-invite-heading">Invite a workspace member</h3>
                <p className="share-hint">
                  Add an existing CoNote account by email. Invitations are rate-limited.
                </p>
                <form
                  className="share-invite-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void inviteMember();
                  }}
                >
                  <label>
                    Email
                    <input
                      type="email"
                      required
                      autoComplete="off"
                      value={inviteEmail}
                      disabled={inviting}
                      onChange={(event) => setInviteEmail(event.target.value)}
                    />
                  </label>
                  <label>
                    Role
                    <select
                      value={inviteRole}
                      disabled={inviting}
                      onChange={(event) => setInviteRole(event.target.value === 'guest' ? 'guest' : 'member')}
                    >
                      <option value="member">Member (can edit)</option>
                      <option value="guest">Guest (view only)</option>
                    </select>
                  </label>
                  <button type="submit" className="btn dark" disabled={inviting || !inviteEmail.trim()}>
                    {inviting ? 'Adding…' : 'Add member'}
                  </button>
                </form>
              </section>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
