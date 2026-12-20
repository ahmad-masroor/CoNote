import { useEffect, useState } from 'react';
import type { ImportRecord, ImportTranscript, PageLastEdit } from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api } from './api';

const SOURCE_NAMES: Record<ImportRecord['sourceType'], string> = {
  chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', markdown: 'Markdown'
};

function Transcript({ pageId, record }: { pageId: string; record: ImportRecord }) {
  const [transcript, setTranscript] = useState<ImportTranscript | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    if (transcript) return;
    setError('');
    api.get<ImportTranscript>(`/pages/${pageId}/import-records/${record.id}/transcript`)
      .then(setTranscript, failure => setError(failure.message));
  };
  return <details className="transcript" onToggle={event => { if (event.currentTarget.open) load(); }}>
    <summary>Original chat ({record.turnCount} messages)</summary>
    {error ? <p className="err" role="alert">{error}</p>
      : !transcript ? <p role="status">Loading transcript…</p>
      : <>
        <ol>{transcript.turns.map((turn, index) => <li key={index}>
          <b>{turn.role === 'user' ? 'You' : SOURCE_NAMES[record.sourceType]}</b>
          <p>{turn.text}</p>
        </li>)}</ol>
        {transcript.truncated && <p className="provenance-limit">This transcript was shortened to fit the storage limit.</p>}
      </>}
  </details>;
}

export default function PageProvenance({ pageId, socket }: { pageId: string; socket: Socket }) {
  const [records, setRecords] = useState<ImportRecord[]>([]);
  const [lastEdit, setLastEdit] = useState<PageLastEdit | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = () => {
      api.get<ImportRecord[]>(`/pages/${pageId}/import-records?page=1&limit=20`)
        .then(items => { if (alive) { setRecords(items); setFailed(false); } })
        .catch(() => { if (alive) setFailed(true); });
      api.get<PageLastEdit>(`/pages/${pageId}/last-edit`)
        .then(value => { if (alive) setLastEdit(value); })
        .catch(() => undefined);
    };
    // Typing sends many block events, so refresh only once they pause.
    const onBlock = (event: { pageId?: string }) => {
      if (event.pageId !== pageId) return;
      clearTimeout(timer);
      timer = setTimeout(load, 1500);
    };
    load();
    socket.on('connect', load);
    socket.on('server:block_applied', onBlock);
    return () => { alive = false; clearTimeout(timer); socket.off('connect', load); socket.off('server:block_applied', onBlock); };
  }, [pageId, socket, attempt]);

  return <>
    {lastEdit && <p className="last-edit">Last edited by {lastEdit.fullName} · <time dateTime={lastEdit.at}>{new Date(lastEdit.at).toLocaleString()}</time></p>}
    {failed ? <p className="provenance-error" role="status">Import details could not load. <button className="link" onClick={() => retry(value => value + 1)}>Retry</button></p>
      : records.length > 0 && <details className="page-provenance">
        <summary>Imported source{records.length === 1 ? '' : 's'} ({records.length})</summary>
        <ul>{records.map(record => <li key={record.id}>
          <span className="provenance-tag">{SOURCE_NAMES[record.sourceType]}</span>
          <span>{record.originalFileName}</span>
          <time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleDateString()}</time>
          <small>{record.blocksCreated} blocks</small>
          {record.turnCount > 0 && <Transcript pageId={pageId} record={record} />}
        </li>)}</ul>
        {records.length === 20 && <p className="provenance-limit">Showing the 20 most recent imports.</p>}
      </details>}
  </>;
}
