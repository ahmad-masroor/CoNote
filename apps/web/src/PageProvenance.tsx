import { useEffect, useState } from 'react';
import type { ImportRecord } from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api } from './api';

const SOURCE_NAMES: Record<ImportRecord['sourceType'], string> = {
  chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', markdown: 'Markdown'
};

export default function PageProvenance({ pageId, socket }: { pageId: string; socket: Socket }) {
  const [records, setRecords] = useState<ImportRecord[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => api.get<ImportRecord[]>(`/pages/${pageId}/import-records?page=1&limit=20`)
      .then(items => { if (alive) { setRecords(items); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    const onBlock = (event: { pageId?: string }) => { if (event.pageId === pageId) void load(); };
    void load();
    socket.on('connect', load);
    socket.on('server:block_applied', onBlock);
    return () => { alive = false; socket.off('connect', load); socket.off('server:block_applied', onBlock); };
  }, [pageId, socket, attempt]);

  if (failed) return <p className="provenance-error" role="status">Import details could not load. <button className="link" onClick={() => retry(value => value + 1)}>Retry</button></p>;
  if (!records.length) return null;
  return <details className="page-provenance">
    <summary>Imported source{records.length === 1 ? '' : 's'} ({records.length})</summary>
    <ul>{records.map(record => <li key={record.id}>
      <span className="provenance-tag">{SOURCE_NAMES[record.sourceType]}</span>
      <span>{record.originalFileName}</span>
      <time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleDateString()}</time>
      <small>{record.blocksCreated} blocks</small>
    </li>)}</ul>
    {records.length === 20 && <p className="provenance-limit">Showing the 20 most recent imports.</p>}
  </details>;
}
