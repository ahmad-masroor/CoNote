import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Block, VersionSnapshotDetail, VersionSnapshotSummary } from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api } from './api';
import { EmptyState, Skeleton, useToast } from './appShell';
import { Dialog, Icon } from './workspaceUI';
import { blockDiffSummary, diffBlocks, type BlockDiffEntry } from './noteDiff';
import './history.css';

const BLOCK_TYPE_LABELS: Record<Block['type'], string> = {
  paragraph: 'Text',
  heading_1: 'Heading 1',
  heading_2: 'Heading 2',
  heading_3: 'Heading 3',
  bullet_list: 'Bulleted list',
  numbered_list: 'Numbered list',
  checklist: 'To-do',
  code_block: 'Code block',
  quote: 'Quote',
  divider: 'Divider',
  callout: 'Callout',
  toggle: 'Toggle', table: 'Table', image: 'Image', file: 'File', bookmark: 'Bookmark',
  embed: 'Embed', equation: 'Equation', columns: 'Columns', page_link: 'Page link',
  toc: 'Table of contents', database_view: 'Database view'
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const MANUAL_VERSION_LIMIT = 100;

function versionLabel(version: VersionSnapshotSummary): string {
  if (version.title) return version.title;
  if (version.isPreRestore) return `Before restore #${version.versionNumber}`;
  if (version.isAutomatic) return `Auto-snapshot #${version.versionNumber}`;
  return `Snapshot #${version.versionNumber}`;
}

function BlockPreview({ block }: { block: Block }) {
  const text = block.content || (block.type === 'divider' ? '' : '(empty block)');
  switch (block.type) {
    case 'heading_1':
      return <h1 className="history-block history-h1">{text}</h1>;
    case 'heading_2':
      return <h2 className="history-block history-h2">{text}</h2>;
    case 'heading_3':
      return <h3 className="history-block history-h3">{text}</h3>;
    case 'bullet_list':
      return <p className="history-block history-list"><span aria-hidden="true">• </span>{text}</p>;
    case 'numbered_list':
      return <p className="history-block history-list"><span aria-hidden="true">1. </span>{text}</p>;
    case 'checklist':
      return (
        <p className="history-block history-list">
          <span aria-hidden="true">{block.properties?.checked ? '☑ ' : '☐ '}</span>
          {text}
        </p>
      );
    case 'code_block':
      return <pre className="history-block history-code"><code>{text}</code></pre>;
    case 'quote':
      return <blockquote className="history-block history-quote">{text}</blockquote>;
    case 'callout':
      return <aside className="history-block history-callout">{text}</aside>;
    case 'divider':
      return <hr className="history-block history-divider" />;
    default:
      return <p className="history-block">{text}</p>;
  }
}

function DiffEntry({ entry }: { entry: BlockDiffEntry }) {
  if (entry.kind === 'unchanged') {
    return (
      <div className="history-diff-row unchanged">
        <span className="history-diff-tag">Same</span>
        <div className="history-diff-body">
          <BlockPreview block={entry.block} />
        </div>
      </div>
    );
  }
  if (entry.kind === 'added') {
    return (
      <div className="history-diff-row added">
        <span className="history-diff-tag">Added</span>
        <div className="history-diff-body">
          <BlockPreview block={entry.block} />
        </div>
      </div>
    );
  }
  if (entry.kind === 'removed') {
    return (
      <div className="history-diff-row removed">
        <span className="history-diff-tag">Removed</span>
        <div className="history-diff-body">
          <BlockPreview block={entry.block} />
        </div>
      </div>
    );
  }
  return (
    <div className="history-diff-row changed">
      <span className="history-diff-tag">Changed</span>
      <div className="history-diff-body">
        <p className="history-diff-text">
          {entry.textDiff.map((part, index) =>
            part.kind === 'delete' ? (
              <del key={index}>{part.value}</del>
            ) : part.kind === 'insert' ? (
              <ins key={index}>{part.value}</ins>
            ) : (
              <span key={index}>{part.value}</span>
            )
          )}
        </p>
        {entry.typeChanged && (
          <p className="history-diff-note">
            Type: {BLOCK_TYPE_LABELS[entry.before.type] ?? entry.before.type} →{' '}
            {BLOCK_TYPE_LABELS[entry.after.type] ?? entry.after.type}
          </p>
        )}
      </div>
    </div>
  );
}

export interface VersionHistoryDialogProps {
  pageId: string;
  open: boolean;
  canWrite: boolean;
  socket: Socket;
  onClose: () => void;
  onRestored?: () => void;
}

export default function VersionHistoryDialog({
  pageId,
  open,
  canWrite,
  socket,
  onClose,
  onRestored
}: VersionHistoryDialogProps) {
  const notify = useToast();
  const [versions, setVersions] = useState<VersionSnapshotSummary[] | null>(null);
  const [currentBlocks, setCurrentBlocks] = useState<Block[] | null>(null);
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<VersionSnapshotDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [viewMode, setViewMode] = useState<'diff' | 'preview'>('diff');
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const versionRequest = useRef(0);

  const loadVersions = useCallback(async (preferredId?: string | null) => {
    const seq = ++versionRequest.current;
    try {
      const list = await api.list<VersionSnapshotSummary>(`/pages/${pageId}/versions`);
      if (seq !== versionRequest.current) return;
      setVersions(list);
      setListError('');
      setSelectedId((current) => {
        const wanted = preferredId ?? current;
        if (wanted && list.some((version) => version.id === wanted)) return wanted;
        return list[0]?.id ?? null;
      });
    } catch (error) {
      if (seq === versionRequest.current) {
        setListError((error as Error).message || 'Could not load version history.');
        setVersions([]);
      }
    }
  }, [pageId]);

  const loadCurrentBlocks = useCallback(async () => {
    try {
      const blocks = await api.get<Block[]>(`/pages/${pageId}/blocks`);
      setCurrentBlocks(blocks);
    } catch {
      setCurrentBlocks([]);
    }
  }, [pageId]);

  useEffect(() => {
    if (!open) return;
    void loadVersions();
    void loadCurrentBlocks();
  }, [open, pageId, loadVersions, loadCurrentBlocks]);

  useEffect(() => {
    if (!open) return;
    setDetail(null);
    setDetailError('');
    if (!selectedId) return;
    let alive = true;
    setDetailLoading(true);
    api
      .get<VersionSnapshotDetail>(`/versions/${selectedId}`)
      .then(
        (result) => {
          if (!alive) return;
          setDetail(result);
          setEditTitle(result.title ?? '');
        },
        (error) => {
          if (!alive) return;
          setDetailError((error as Error).message || 'Could not load that version.');
        }
      )
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, selectedId]);

  useEffect(() => {
    if (!open) return;
    const refresh = () => {
      void loadVersions(selectedId);
      void loadCurrentBlocks();
    };
    const onVersionUpdated = () => {
      void loadVersions(selectedId);
    };
    const onBlocks = (event: { block?: Block }) => {
      if (event.block?.pageId === pageId) void loadCurrentBlocks();
    };
    const handlers: Record<string, (event: any) => void> = {
      'server:version_restored': refresh,
      'server:version_updated': onVersionUpdated,
      'server:block_applied': onBlocks,
      connect: refresh
    };
    for (const [name, handler] of Object.entries(handlers)) socket.on(name, handler);
    return () => {
      for (const [name, handler] of Object.entries(handlers)) socket.off(name, handler);
    };
  }, [open, socket, pageId, loadVersions, loadCurrentBlocks, selectedId]);

  const selected = useMemo(
    () => versions?.find((version) => version.id === selectedId) ?? null,
    [versions, selectedId]
  );
  const manualNamedCount = useMemo(
    () =>
      versions?.filter(
        (version) => !version.isPreRestore && (!version.isAutomatic || Boolean(version.title))
      ).length ?? 0,
    [versions]
  );
  const atManualVersionLimit = manualNamedCount >= MANUAL_VERSION_LIMIT;
  const renameBlocked =
    atManualVersionLimit &&
    !!selected &&
    selected.isAutomatic === true &&
    !selected.title;

  const diffEntries = useMemo(() => {
    if (!detail || !currentBlocks) return [];
    return diffBlocks(currentBlocks, detail.blocksData);
  }, [detail, currentBlocks]);

  const summary = useMemo(() => blockDiffSummary(diffEntries), [diffEntries]);
  const visibleEntries = useMemo(
    () => (showUnchanged ? diffEntries : diffEntries.filter((entry) => entry.kind !== 'unchanged')),
    [diffEntries, showUnchanged]
  );

  async function createSnapshot() {
    if (!canWrite || savingName) return;
    setSavingName(true);
    try {
      const created = await api.post<VersionSnapshotSummary>(`/pages/${pageId}/versions`, {
        title: draftTitle.trim() || null
      });
      setDraftTitle('');
      notify('Version snapshot saved.');
      await loadVersions(created.id);
    } catch (error) {
      const message =
        (error as { code?: string }).code === 'VERSION_LIMIT_REACHED'
          ? `This page has reached the ${MANUAL_VERSION_LIMIT} manual or named version limit. New snapshots are blocked until versions are removed.`
          : (error as Error).message || 'Could not save a snapshot.';
      notify(message, { tone: 'error' });
    } finally {
      setSavingName(false);
    }
  }

  async function renameSelected() {
    if (!canWrite || !selected || renaming) return;
    const title = editTitle.trim();
    if (!title) return;
    setRenaming(true);
    try {
      const updated = await api.patch<VersionSnapshotSummary>(`/versions/${selected.id}`, { title });
      setVersions((list) =>
        list ? list.map((version) => (version.id === updated.id ? { ...version, ...updated } : version)) : list
      );
      setDetail((current) => (current && current.id === updated.id ? { ...current, ...updated } : current));
      notify('Version renamed.');
    } catch (error) {
      const message =
        (error as { code?: string }).code === 'VERSION_LIMIT_REACHED'
          ? `This page has reached the ${MANUAL_VERSION_LIMIT} manual or named version limit. Naming another snapshot is blocked until versions are removed.`
          : (error as Error).message || 'Could not rename the version.';
      notify(message, { tone: 'error' });
    } finally {
      setRenaming(false);
    }
  }

  async function restoreSelected() {
    if (!canWrite || !selected || restoring) return;
    if (
      !window.confirm(
        `Restore ${versionLabel(selected)}? The current page will be saved as a pre-restore snapshot first.`
      )
    ) {
      return;
    }
    setRestoring(true);
    try {
      await api.post(`/pages/${pageId}/versions/${selected.id}/restore`);
      notify(`Restored version #${selected.versionNumber}.`);
      await loadVersions(selected.id);
      await loadCurrentBlocks();
      onRestored?.();
    } catch (error) {
      notify((error as Error).message || 'Could not restore that version.', { tone: 'error' });
    } finally {
      setRestoring(false);
    }
  }

  return (
    <Dialog className="history-dialog" open={open} onDismiss={onClose} aria-labelledby="history-heading">
      <div className="history-head">
        <div>
          <p className="eyebrow">Page history</p>
          <h2 id="history-heading">Version history</h2>
        </div>
        <button type="button" className="icon-button" data-dialog-focus aria-label="Close version history" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>

      {!canWrite && (
        <p className="history-readonly">You can preview history, but restoring and naming versions needs edit access.</p>
      )}

      {canWrite && (
        <form
          className="history-create"
          onSubmit={(event) => {
            event.preventDefault();
            void createSnapshot();
          }}
        >
          <label htmlFor="history-new-title">Save current page as a version</label>
          <div className="history-create-row">
            <input
              id="history-new-title"
              value={draftTitle}
              maxLength={200}
              placeholder="Optional name, e.g. Before restructuring"
              onChange={(event) => setDraftTitle(event.target.value)}
            />
            <button type="submit" className="btn dark" disabled={savingName || atManualVersionLimit}>
              {savingName ? 'Saving…' : 'Snapshot'}
            </button>
          </div>
          {atManualVersionLimit && (
            <p className="history-limit-note" role="status">
              Manual/named version limit reached ({MANUAL_VERSION_LIMIT}). Pre-restore and automatic snapshots are still kept automatically.
            </p>
          )}
        </form>
      )}

      <div className="history-layout">
        <div className="history-list" aria-label="Snapshots">
          {listError ? (
            <div className="history-error" role="alert">
              <p>{listError}</p>
              <button type="button" className="link" onClick={() => void loadVersions()}>
                Retry
              </button>
            </div>
          ) : versions === null ? (
            <Skeleton label="Loading version history..." lines={4} />
          ) : versions.length === 0 ? (
            <EmptyState
              title="No snapshots yet."
              description="Snapshots are saved automatically as the page changes, or you can save one now."
            />
          ) : (
            <ul className="history-versions">
              {versions.map((version) => (
                <li key={version.id} className={`history-version${selectedId === version.id ? ' on' : ''}`}>
                  <button
                    type="button"
                    className="history-version-btn"
                    aria-pressed={selectedId === version.id}
                    onClick={() => setSelectedId(version.id)}
                  >
                    <b>{versionLabel(version)}</b>
                    <span className="history-version-meta">
                      #{version.versionNumber} · {formatTime(version.createdAt)}
                    </span>
                    <span className="history-version-meta">
                      {version.author?.fullName || 'Workspace member'} · {version.blockCount}{' '}
                      {version.blockCount === 1 ? 'block' : 'blocks'}
                    </span>
                    <span className="history-tags">
                      {version.title && <span className="history-tag is-named">Named</span>}
                      {version.isPreRestore && <span className="history-tag is-pre-restore">Pre-restore</span>}
                      {version.isAutomatic && <span className="history-tag">Auto</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="history-detail" aria-live="polite">
          {!selectedId ? (
            <EmptyState title="Pick a snapshot to preview." description="Choose a version on the left to inspect its blocks." />
          ) : detailLoading ? (
            <Skeleton label="Loading snapshot..." lines={5} />
          ) : detailError ? (
            <div className="history-error" role="alert">
              <p>{detailError}</p>
              <button type="button" className="btn ghost small" onClick={() => setSelectedId(selectedId)}>
                Retry
              </button>
            </div>
          ) : detail && selected ? (
            <>
              <div className="history-detail-head">
                <div>
                  <h3>{versionLabel(selected)}</h3>
                  <p className="dim">
                    #{selected.versionNumber} · {formatTime(selected.createdAt)} · {selected.author?.fullName || 'Workspace member'} · {selected.blockCount} blocks
                  </p>
                </div>
                <div className="history-detail-actions">
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => setViewMode((mode) => (mode === 'diff' ? 'preview' : 'diff'))}
                  >
                    {viewMode === 'diff' ? 'Preview version' : 'Diff against current'}
                  </button>
                  {canWrite && (
                    <button type="button" className="btn dark small" disabled={restoring} onClick={() => void restoreSelected()}>
                      {restoring ? 'Restoring…' : 'Restore'}
                    </button>
                  )}
                </div>
              </div>

              {canWrite && (
                <form
                  className="history-rename"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void renameSelected();
                  }}
                >
                  <label htmlFor="history-rename-title">Name this version</label>
                  <div className="history-rename-row">
                    <input
                      id="history-rename-title"
                      value={editTitle}
                      maxLength={200}
                      placeholder="Add a name to this snapshot"
                      onChange={(event) => setEditTitle(event.target.value)}
                    />
                    <button
                      type="submit"
                      className="btn ghost small"
                      disabled={renaming || !editTitle.trim() || renameBlocked}
                      title={
                        renameBlocked
                          ? 'Manual/named version limit reached. Naming this snapshot is blocked.'
                          : undefined
                      }
                    >
                      {renaming ? 'Saving…' : 'Rename'}
                    </button>
                  </div>
                  {renameBlocked && (
                    <p className="history-limit-note" role="status">
                      Naming this automatic snapshot would exceed the {MANUAL_VERSION_LIMIT} manual/named version limit.
                    </p>
                  )}
                </form>
              )}

              {viewMode === 'diff' ? (
                <div className="history-diff">
                  <div className="history-diff-toolbar">
                    <p className="history-diff-summary" role="status">
                      {summary.added} added · {summary.removed} removed · {summary.changed} changed
                    </p>
                    <label className="comments-check">
                      <input
                        type="checkbox"
                        checked={showUnchanged}
                        onChange={(event) => setShowUnchanged(event.target.checked)}
                      />
                      Show unchanged
                    </label>
                  </div>
                  {visibleEntries.length === 0 ? (
                    <EmptyState
                      title={diffEntries.length === 0 ? 'This snapshot is empty.' : 'This version matches the current page.'}
                      description={diffEntries.length > 0 ? 'Turn on “Show unchanged” to see every block.' : undefined}
                    />
                  ) : (
                    <div className="history-diff-list">
                      {visibleEntries.map((entry, index) => (
                        <DiffEntry
                          key={
                            entry.kind === 'changed'
                              ? `${entry.before.id}-${index}`
                              : `${entry.kind}-${entry.block.id}-${index}`
                          }
                          entry={entry}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="history-preview" aria-label="Read-only version preview">
                  {detail.blocksData.length === 0 ? (
                    <EmptyState title="This snapshot has no blocks." />
                  ) : (
                    detail.blocksData.map((block) => <BlockPreview key={block.id} block={block} />)
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
