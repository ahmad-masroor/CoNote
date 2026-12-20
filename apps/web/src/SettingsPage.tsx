import { useState, type FormEvent } from 'react';
import type { UserSummary, Workspace } from '@conote/contracts';
import { api } from './api';
import { useToast } from './appShell';
import { canArchiveWorkspace, canEditWorkspaceSettings } from './settingsLogic';
import NotificationSettings from './NotificationSettings';
import { TOUR_EVENT } from './OnboardingTour';
import { applyTheme, readThemePreference, type ThemePreference } from './theme';

type Props = {
  user: UserSummary;
  workspace: Workspace;
  onUserUpdated: (user: UserSummary) => void;
  onWorkspaceUpdated: (workspace: Workspace) => void;
};

export default function SettingsPage({ user, workspace, onUserUpdated, onWorkspaceUpdated }: Props) {
  const notify = useToast();
  const [name, setName] = useState(user.fullName);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl ?? '');
  const [color, setColor] = useState(user.color);
  const [workspaceName, setWorkspaceName] = useState(workspace.name);
  const [workspaceSlug, setWorkspaceSlug] = useState(workspace.slug);
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const [profileBusy, setProfileBusy] = useState(false);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const canManageWorkspace = canEditWorkspaceSettings(workspace.role);
  const canArchive = canArchiveWorkspace(workspace.role);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (profileBusy) return;
    setProfileBusy(true);
    try {
      const updated = await api.patch<UserSummary>('/users/me', {
        fullName: name.trim(),
        avatarUrl: avatarUrl.trim() || null,
        color
      });
      onUserUpdated(updated);
      notify('Profile saved.');
    } catch (error) {
      notify(error.message || 'Could not save profile.', { tone: 'error' });
    } finally {
      setProfileBusy(false);
    }
  }

  async function saveWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManageWorkspace || workspaceBusy) return;
    setWorkspaceBusy(true);
    try {
      const updated = await api.patch<Workspace>(`/workspaces/${workspace.id}`, {
        name: workspaceName.trim(),
        slug: workspaceSlug.trim().toLowerCase()
      });
      onWorkspaceUpdated(updated);
      notify('Workspace settings saved.');
    } catch (error) {
      notify(error.message || 'Could not save workspace settings.', { tone: 'error' });
    } finally {
      setWorkspaceBusy(false);
    }
  }

  async function archiveWorkspace() {
    if (!canArchive || workspaceBusy || !window.confirm(`Archive “${workspace.name}”? Members will lose access until it is restored.`)) return;
    setWorkspaceBusy(true);
    try {
      const updated = await api.patch<Workspace>(`/workspaces/${workspace.id}`, { isArchived: true });
      onWorkspaceUpdated(updated);
      notify('Workspace archived.');
    } catch (error) {
      notify(error.message || 'Could not archive workspace.', { tone: 'error' });
    } finally {
      setWorkspaceBusy(false);
    }
  }

  return (
    <section className="dash settings-page">
      <p className="eyebrow">Workspace and account</p>
      <h1 className="display">Settings</h1>
      <p className="lede">Manage your profile and the workspace you are using.</p>

      <section className="card settings-card" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading">Appearance</h2>
        <p className="dim">Choose a theme or follow your device setting.</p>
        <label>Color theme<select value={theme} onChange={event => {
          const next = event.target.value as ThemePreference;
          setTheme(next);
          applyTheme(next);
        }}>
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select></label>
        <button type="button" className="btn ghost" onClick={() => dispatchEvent(new Event(TOUR_EVENT))}>Replay the welcome tour</button>
      </section>

      <NotificationSettings />

      <form className="card settings-card" onSubmit={saveProfile}>
        <h2>Your profile</h2>
        <p className="dim">This name and color appear in comments and collaboration indicators.</p>
        <label>Full name<input maxLength={100} autoComplete="name" required value={name} disabled={profileBusy} onChange={event => setName(event.target.value)} /></label>
        <label>Avatar image URL<input type="url" maxLength={2048} autoComplete="url" value={avatarUrl} disabled={profileBusy} onChange={event => setAvatarUrl(event.target.value)} placeholder="Optional HTTPS image URL" /></label>
        <label className="settings-color">Avatar color<input type="color" value={color} disabled={profileBusy} onChange={event => setColor(event.target.value)} /></label>
        <button className="btn dark" disabled={profileBusy}>{profileBusy ? 'Saving...' : 'Save profile'}</button>
      </form>

      <form className="card settings-card" onSubmit={saveWorkspace}>
        <h2>Workspace</h2>
        <p className="dim">Your role: <strong>{workspace.role ?? 'member'}</strong>. {canManageWorkspace ? 'Owners and admins can change workspace details.' : 'Only workspace admins can change these details.'}</p>
        <label>Workspace name<input maxLength={100} required value={workspaceName} disabled={!canManageWorkspace || workspaceBusy} onChange={event => setWorkspaceName(event.target.value)} /></label>
        <label>Workspace slug<input maxLength={64} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required value={workspaceSlug} disabled={!canManageWorkspace || workspaceBusy} onChange={event => setWorkspaceSlug(event.target.value.toLowerCase())} /></label>
        <button className="btn dark" disabled={!canManageWorkspace || workspaceBusy}>{workspaceBusy ? 'Saving...' : 'Save workspace'}</button>
        {canArchive && <div className="settings-danger"><h3>Archive workspace</h3><p className="dim">Archiving makes the workspace read-only. The owner can restore it later.</p><button type="button" className="btn danger" disabled={workspaceBusy || workspace.isArchived} onClick={() => void archiveWorkspace()}>{workspace.isArchived ? 'Workspace archived' : 'Archive workspace'}</button></div>}
      </form>
    </section>
  );
}
