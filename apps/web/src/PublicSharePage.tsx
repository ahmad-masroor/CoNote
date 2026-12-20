import { useEffect, useMemo, useState } from 'react';
import type { DuplicatePageResponse, SharedPageResponse, UserSummary, Workspace } from '@conote/contracts';
import { api } from './api';
import { Skeleton, useToast } from './appShell';
import BlockView, { numberBlocks } from './BlockView';
import './publicShare.css';

interface ShareError {
  status?: number;
  code?: string;
  message: string;
}

function describeShareError(error: ShareError): { title: string; body: string; signIn?: boolean } {
  if (error.status === 410 || error.code === 'SHARE_LINK_EXPIRED') {
    return {
      title: 'This share link has expired.',
      body: 'Ask the page owner for a fresh link to keep reading this page.'
    };
  }
  if (error.status === 404 || error.code === 'SHARE_LINK_NOT_FOUND' || error.code === 'PAGE_NOT_FOUND') {
    return {
      title: 'This share link is no longer available.',
      body: 'It may have been revoked, or the shared page was moved to trash or deleted.'
    };
  }
  if (error.status === 401 || error.code === 'UNAUTHORIZED') {
    return {
      title: 'This page is only available to workspace members.',
      body: 'Sign in with a CoNote account that belongs to the workspace, then open this link again.',
      signIn: true
    };
  }
  if (error.status === 403 || error.code === 'FORBIDDEN' || error.code === 'INSUFFICIENT_PERMISSIONS') {
    return {
      title: "You don't have access to this page.",
      body: 'This link is limited to workspace members. Ask a workspace admin for access.'
    };
  }
  return {
    title: 'Could not open this shared page.',
    body: error.message || 'Something went wrong while loading the link. Try again shortly.'
  };
}

export default function PublicSharePage({
  token,
  user
}: {
  token: string;
  user: UserSummary | null;
}) {
  const notify = useToast();
  const [data, setData] = useState<SharedPageResponse | null>(null);
  const [error, setError] = useState<ShareError | null>(null);
  const [loading, setLoading] = useState(true);
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [targetWorkspaceId, setTargetWorkspaceId] = useState('');
  const [duplicating, setDuplicating] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get<SharedPageResponse>(`/share-links/${encodeURIComponent(token)}`)
      .then(
        (result) => {
          if (alive) setData(result);
        },
        (loadError) => {
          if (!alive) return;
          setData(null);
          setError({
            status: (loadError as ShareError).status,
            code: (loadError as ShareError).code,
            message: (loadError as ShareError).message || 'Could not open this link.'
          });
        }
      )
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [token]);

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex,nofollow';
    const existing = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const previous = existing?.getAttribute('content');
    if (existing) existing.setAttribute('content', 'noindex,nofollow');
    else document.head.appendChild(meta);
    return () => {
      if (existing) {
        if (previous === null || previous === undefined) existing.remove();
        else existing.setAttribute('content', previous);
      } else {
        meta.remove();
      }
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setWorkspaces(null);
      return;
    }
    let alive = true;
    api
      .list<Workspace>('/workspaces?includeArchived=true')
      .then(
        (list) => {
          if (!alive) return;
          const editable = list.filter(
            (workspace) =>
              !workspace.isArchived &&
              (workspace.role === 'owner' || workspace.role === 'admin' || workspace.role === 'member')
          );
          setWorkspaces(editable);
          setTargetWorkspaceId((current) =>
            editable.some((workspace) => workspace.id === current) ? current : editable[0]?.id ?? ''
          );
        },
        () => {
          if (alive) setWorkspaces([]);
        }
      );
    return () => {
      alive = false;
    };
  }, [user]);

  const errorCopy = useMemo(() => (error ? describeShareError(error) : null), [error]);

  async function duplicateToWorkspace() {
    if (!user || !targetWorkspaceId || duplicating) return;
    setDuplicating(true);
    try {
      const result = await api.post<DuplicatePageResponse>(
        `/share-links/${encodeURIComponent(token)}/duplicate`,
        { workspaceId: targetWorkspaceId }
      );
      notify('Shared page duplicated to your workspace.');
      window.location.hash = `/p/${result.page.id}`;
    } catch (duplicateError) {
      const status = (duplicateError as { status?: number }).status;
      const code = (duplicateError as { code?: string }).code;
      const message =
        status === 410
          ? 'This share link expired before the page could be duplicated.'
          : code === 'DUPLICATE_LIMIT_EXCEEDED'
            ? (duplicateError as Error).message
            : (duplicateError as Error).message || 'Could not duplicate this page.';
      notify(message, { tone: 'error' });
    } finally {
      setDuplicating(false);
    }
  }

  return (
    <main className="public-share-page">
      <header className="public-share-top">
        <a className="brand" href="#/">
          <span className="logo" aria-hidden="true">c.</span> CoNote
        </a>
        <span className="tag">Shared page · Read-only</span>
      </header>

      {loading ? (
        <section className="public-share-card">
          <Skeleton label="Loading shared page..." lines={5} />
        </section>
      ) : error && errorCopy ? (
        <section className="public-share-card public-share-state">
          <p className="eyebrow">Shared page</p>
          <h1 className="display">{errorCopy.title}</h1>
          <p className="lede">{errorCopy.body}</p>
          {errorCopy.signIn && !user && (
            <a className="btn dark" href="#/">
              Sign in to CoNote
            </a>
          )}
        </section>
      ) : data ? (
        <>
          <article className="public-share-card">
            <p className="eyebrow">Shared page</p>
            <h1 className="public-share-title">
              {data.page.icon && <span aria-hidden="true">{data.page.icon} </span>}
              {data.page.title}
            </h1>
            <p className="public-share-meta">
              Read-only preview
              {data.share.isPublic
                ? ' · public link'
                : ' · workspace members only'}
              {data.share.expiresAt ? ` · expires ${new Date(data.share.expiresAt).toLocaleString()}` : ''}
            </p>
            <div className="public-share-blocks">
              {data.blocks.length === 0 ? (
                <p className="dim">This page has no content yet.</p>
              ) : (
                (() => { const numbers = numberBlocks(data.blocks); return data.blocks.map((block) => <BlockView key={block.id} block={block} number={numbers.get(block.id)} />); })()
              )}
            </div>
          </article>

          <section className="public-share-duplicate" aria-label="Duplicate shared page">
            <h2>Keep a copy</h2>
            {!user ? (
              <>
                <p>Sign in to duplicate this read-only page into your workspace.</p>
                <a className="btn dark" href="#/">
                  Sign in to duplicate
                </a>
              </>
            ) : workspaces === null ? (
              <p className="dim" role="status">
                Loading your workspaces…
              </p>
            ) : workspaces.length === 0 ? (
              <p className="dim">
                You need edit access to a workspace before you can duplicate this page.
              </p>
            ) : (
              <form
                className="public-share-duplicate-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void duplicateToWorkspace();
                }}
              >
                <label htmlFor="duplicate-workspace">Workspace</label>
                <select
                  id="duplicate-workspace"
                  value={targetWorkspaceId}
                  disabled={duplicating}
                  onChange={(event) => setTargetWorkspaceId(event.target.value)}
                >
                  {workspaces.map((workspace) => (
                    <option key={workspace.id} value={workspace.id}>
                      {workspace.name}
                    </option>
                  ))}
                </select>
                <button type="submit" className="btn orange" disabled={!targetWorkspaceId || duplicating}>
                  {duplicating ? 'Duplicating…' : 'Duplicate to my workspace'}
                </button>
              </form>
            )}
          </section>
        </>
      ) : null}
    </main>
  );
}
