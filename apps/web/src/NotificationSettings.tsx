import { useEffect, useState } from 'react';
import type { NotificationPreferences, NotificationType } from '@conote/contracts';
import { api } from './api';

const LABELS: Record<NotificationType, string> = {
  mention: 'Someone mentions me',
  comment: 'Someone replies to or comments on my content',
  invite: 'I am added to a workspace, or my invite is accepted',
  permission_change: 'My workspace role changes'
};
const PATH = '/users/me/notification-preferences';

export default function NotificationSettings() {
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api.get<NotificationPreferences>(PATH).then(
      value => { if (alive) setPreferences(value); },
      failure => { if (alive) setError(failure.message); }
    );
    return () => { alive = false; };
  }, []);

  async function change(type: NotificationType, enabled: boolean) {
    setBusy(true); setError('');
    try {
      setPreferences(await api.patch<NotificationPreferences>(PATH, { [type]: enabled }));
    } catch (failure) {
      setError(failure.message);
    } finally { setBusy(false); }
  }

  return <section className="card settings-card" aria-labelledby="notification-settings-heading">
    <h2 id="notification-settings-heading">Notifications</h2>
    <p className="dim">Choose which in-app notifications you receive.</p>
    {preferences ? (Object.keys(LABELS) as NotificationType[]).map(type => <label key={type} className="check-row">
      <input type="checkbox" checked={preferences[type]} disabled={busy} onChange={event => void change(type, event.target.checked)} />
      <span>{LABELS[type]}</span>
    </label>) : !error && <p className="empty" role="status">Loading preferences...</p>}
    {error && <p className="err" role="alert">{error}</p>}
  </section>;
}
