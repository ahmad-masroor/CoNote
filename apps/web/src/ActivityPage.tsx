import { useEffect, useState } from 'react';
import type { ActivityItem, Workspace } from '@conote/contracts';
import { api } from './api';

const VERBS: Record<ActivityItem['type'], string> = {
  page_created: 'created', page_edited: 'edited', comment: 'commented on', import: 'imported into'
};

export default function ActivityPage({ workspace }: { workspace: Workspace }) {
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [error, setError] = useState(''), [attempt, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    setError('');
    api.get<ActivityItem[]>(`/workspaces/${workspace.id}/activity?limit=50`).then(
      list => { if (alive) setItems(list); },
      failure => { if (alive) setError(failure.message); }
    );
    return () => { alive = false; };
  }, [workspace.id, attempt]);

  return <section className="dash">
    <p className="eyebrow">{workspace.name}</p>
    <h1 className="display">Activity</h1>
    <div className="rowhead"><h2>Recent changes</h2><button className="link" onClick={() => retry(n => n + 1)}>Refresh</button></div>
    {error ? <p className="err" role="alert">Could not load activity. {error}</p>
      : !items ? <p className="empty" role="status">Loading activity...</p>
      : !items.length ? <p className="empty" role="status">Nothing has happened here yet.</p>
      : <ul className="member-list">{items.map(item => <li key={item.id}>
        <div><strong>{item.actorName} {VERBS[item.type]} <a href={`#/p/${item.pageId}`}>{item.pageTitle}</a></strong>
          <span><time dateTime={item.at}>{new Date(item.at).toLocaleString()}</time></span></div>
      </li>)}</ul>}
  </section>;
}
