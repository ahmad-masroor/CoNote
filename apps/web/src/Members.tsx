import { useEffect, useState, type FormEvent } from 'react';
import type { Workspace, WorkspaceMember, WorkspaceRole } from '@conote/contracts';
import { api } from './api';
import { canChangeMemberRole, canRemoveMember, roleChoices } from './membersLogic';
import InviteLinks from './InviteLinks';
import './members.css';

export default function Members({ workspace, currentUserId }: { workspace: Workspace; currentUserId: string }) {
  const [members, setMembers] = useState<WorkspaceMember[] | null>(null);
  const [loadError, setLoadError] = useState(''), [attempt, retry] = useState(0);
  const [email, setEmail] = useState(''), [role, setRole] = useState<'member' | 'guest'>('member');
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const canAdd = !workspace.isArchived && (workspace.role === 'owner' || workspace.role === 'admin');
  const path = `/workspaces/${workspace.id}/members`;

  useEffect(() => {
    let alive = true;
    setLoadError('');
    api.list<WorkspaceMember>(path).then(
      list => { if (alive) setMembers(list); },
      error => { if (alive) setLoadError(error.message); }
    );
    return () => { alive = false; };
  }, [path, attempt]);

  async function addTeammate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAdd || busy || !email.trim()) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const member = await api.post<WorkspaceMember>(path, { email: email.trim(), role });
      setMembers(list => list ? [...list.filter(item => item.id !== member.id), member] : [member]);
      setEmail('');
      setFeedback({ error: false, text: `Added ${member.user?.fullName || email}. They can refresh their workspace list to join.` });
    } catch (error) {
      const text = error.code === 'USER_NOT_FOUND' ? 'No CoNote account has that email. Ask your teammate to register first.'
        : error.code === 'MEMBER_ALREADY_EXISTS' ? 'That teammate is already a member of this workspace.'
        : error.status === 403 ? 'You do not have permission to add members to this workspace.'
        : error.message || 'Could not add the teammate. Try again.';
      setFeedback({ error: true, text });
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(member: WorkspaceMember, nextRole: WorkspaceRole) {
    if (!canChangeMemberRole(workspace.role, member.role, currentUserId, member.userId, workspace.isArchived) || nextRole === member.role) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const updated = await api.patch<WorkspaceMember>(`${path}/${member.userId}`, { role: nextRole });
      setMembers(list => list?.map(item => item.id === updated.id ? updated : item) ?? [updated]);
      setFeedback({ error: false, text: `${updated.user?.fullName || 'Member'} is now ${updated.role}.` });
    } catch (error) {
      setFeedback({ error: true, text: error.message || 'Could not change this member role.' });
      retry(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member: WorkspaceMember) {
    if (!canRemoveMember(workspace.role, member.role, currentUserId, member.userId, workspace.isArchived)) return;
    const label = member.user?.fullName || member.user?.email || 'this member';
    if (!window.confirm(member.userId === currentUserId ? 'Leave this workspace?' : `Remove ${label} from this workspace?`)) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      await api.del(`${path}/${member.userId}`);
      setMembers(list => list?.filter(item => item.id !== member.id) ?? []);
      setFeedback({ error: false, text: member.userId === currentUserId ? 'You left the workspace.' : `${label} was removed.` });
    } catch (error) {
      setFeedback({ error: true, text: error.message || 'Could not remove this member.' });
      retry(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dash">
      <p className="eyebrow">{workspace.name}</p>
      <h1 className="display">Members</h1>
      <p className="lede">See who can access this workspace and what they can do.</p>
      {canAdd && <form className="card member-form" onSubmit={addTeammate}>
        <h2>Add a teammate</h2>
        <p className="dim">Use the email of an existing CoNote account. No email invitation is sent.</p>
        <label>Teammate email<input type="email" autoComplete="off" value={email} required disabled={busy} onChange={e => setEmail(e.target.value)} /></label>
        <label>Workspace role<select value={role} disabled={busy} onChange={e => setRole(e.target.value === 'guest' ? 'guest' : 'member')}>
          <option value="member">Member (can edit)</option>
          <option value="guest">Guest (view only)</option>
        </select></label>
        <button className="btn dark" disabled={busy || !members}>{busy ? 'Adding...' : 'Add teammate'}</button>
      </form>}
      {canAdd && <InviteLinks workspace={workspace} />}
      {feedback && <p className={feedback.error ? 'err' : 'dim'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      <div className="rowhead">
        <h2>Workspace members</h2>
        <button className="link" disabled={busy} onClick={() => { setMembers(null); retry(n => n + 1); }}>Refresh members</button>
      </div>
      {loadError ? <p className="err" role="alert">Could not load members. {loadError}</p>
        : members ? <ul className="member-list">
          {members.map(member => {
            const canChange = canChangeMemberRole(workspace.role, member.role, currentUserId, member.userId, workspace.isArchived);
            const canRemove = canRemoveMember(workspace.role, member.role, currentUserId, member.userId, workspace.isArchived);
            return <li key={member.id}>
              <div><strong>{member.user?.fullName || 'Workspace member'}{member.userId === currentUserId ? ' (you)' : ''}</strong>{member.user && <span>{member.user.email}</span>}</div>
              <div className="member-actions">
                {canChange ? <label><span className="sr-only">Role for {member.user?.fullName || 'member'}</span><select aria-label={`Role for ${member.user?.fullName || 'member'}`} value={member.role} disabled={busy} onChange={event => void changeRole(member, event.target.value as WorkspaceRole)}>
                  {roleChoices(workspace.role as WorkspaceRole).map(option => <option key={option} value={option}>{option}</option>)}
                </select></label> : <span className="member-role">{member.role}</span>}
                {canRemove && <button className="btn ghost member-remove" disabled={busy} onClick={() => void removeMember(member)}>{member.userId === currentUserId ? 'Leave' : 'Remove'}</button>}
              </div>
            </li>;
          })}
        </ul>
        : <p className="empty" role="status">Loading members...</p>}
    </section>
  );
}
