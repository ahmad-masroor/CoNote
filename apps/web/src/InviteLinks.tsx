import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AcceptInviteResponse, CreateInviteResponse, InviteRole, Workspace, WorkspaceInvite } from '@conote/contracts';
import { api } from './api';

const inviteUrl = (token: string) => `${location.origin}${location.pathname}#/invite/${token}`;

/** Invitations for people who may not have an account yet. */
export default function InviteLinks({ workspace }: { workspace: Workspace }) {
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [email, setEmail] = useState(''), [role, setRole] = useState<InviteRole>('member');
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [copied, setCopied] = useState(false);
  const path = `/workspaces/${workspace.id}/invites`;
  const load = () => api.get<WorkspaceInvite[]>(path).then(setInvites, failure => setError(failure.message));
  useEffect(() => { void load(); }, [path]);

  async function create(target: string, targetRole: InviteRole) {
    setBusy(true); setError(''); setCopied(false);
    try {
      const { invite, token } = await api.post<CreateInviteResponse>(path, { email: target, role: targetRole });
      setLink({ email: invite.email, url: inviteUrl(token) });
      setEmail('');
      await load();
    } catch (failure) {
      setError(failure.message);
    } finally { setBusy(false); }
  }

  async function revoke(invite: WorkspaceInvite) {
    if (!window.confirm(`Revoke the invite for ${invite.email}?`)) return;
    setBusy(true); setError('');
    try {
      await api.del(`${path}/${invite.id}`);
      if (link?.email === invite.email) setLink(null);
      await load();
    } catch (failure) {
      setError(failure.message);
    } finally { setBusy(false); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link!.url);
      setCopied(true);
    } catch {
      setError('Could not copy. Select the link and copy it manually.');
    }
  }

  return <>
    <form className="card member-form" onSubmit={(event: FormEvent) => { event.preventDefault(); void create(email.trim(), role); }}>
      <h2>Invite by link</h2>
      <p className="dim">For someone without an account yet. Send the link yourself; it works once, for this email only, and expires in 7 days.</p>
      <label>Invitee email<input type="email" autoComplete="off" required value={email} disabled={busy} onChange={event => setEmail(event.target.value)} /></label>
      <label>Invited role<select value={role} disabled={busy} onChange={event => setRole(event.target.value as InviteRole)}>
        <option value="member">Member (can edit)</option>
        <option value="guest">Guest (view only)</option>
        {workspace.role === 'owner' && <option value="admin">Admin</option>}
      </select></label>
      <button className="btn dark" disabled={busy}>{busy ? 'Working...' : 'Create invite link'}</button>
      {link && <div className="invite-link">
        <label>Link for {link.email} (shown once)<input readOnly value={link.url} onFocus={event => event.target.select()} /></label>
        <div className="invite-link-actions">
          <button type="button" className="btn ghost" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy link'}</button>
          <a className="btn ghost" href={`mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent(`Join ${workspace.name} on CoNote`)}&body=${encodeURIComponent(`You are invited to ${workspace.name} on CoNote. Sign in or register with this email address, then open:\n\n${link.url}\n\nThe link works once and expires in 7 days.`)}`}>Email this link</a>
        </div>
      </div>}
      {error && <p className="err" role="alert">{error}</p>}
    </form>
    {invites.length > 0 && <>
      <div className="rowhead"><h2>Pending invites</h2></div>
      <ul className="member-list">{invites.map(invite => <li key={invite.id}>
        <div><strong>{invite.email}</strong><span>{invite.role} · expires {new Date(invite.expiresAt).toLocaleDateString()}</span></div>
        <div className="member-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void create(invite.email, invite.role)}>New link</button>
          <button type="button" className="btn ghost member-remove" disabled={busy} onClick={() => void revoke(invite)}>Revoke</button>
        </div>
      </li>)}</ul>
    </>}
  </>;
}

export function AcceptInvite({ token, onAccepted }: { token: string; onAccepted: (workspaceId: string) => void }) {
  const [error, setError] = useState('');
  const started = useRef('');
  useEffect(() => {
    // The link is single-use, so a re-run of this effect must not send it twice.
    if (started.current === token) return;
    started.current = token;
    api.post<AcceptInviteResponse>('/invites/accept', { token }).then(
      result => onAccepted(result.workspaceId),
      failure => setError(failure.message)
    );
  }, [token]);
  return <section className="dash">
    <p className="eyebrow">Invitation</p>
    <h1 className="display">Joining<br />a workspace.</h1>
    {error ? <><p className="err" role="alert">{error}</p><a className="btn ghost" href="#/">Back to overview</a></>
      : <p className="empty" role="status">Checking your invite...</p>}
  </section>;
}
