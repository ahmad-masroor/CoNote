import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from 'react';
import type {
  Block,
  Comment,
  PageCommentMeta,
  UserSummary,
  Workspace,
  WorkspaceMember
} from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api } from './api';
import { useToast } from './appShell';
import './comments.css';

const TYPE_LABELS: Record<Block['type'], string> = {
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

const MAX_VISIBLE_MEMBERS = 8;

function normalizeComment(comment: Comment): Comment {
  return {
    ...comment,
    parentId: comment.parentId ?? null,
    mentions: comment.mentions ?? []
  };
}

function sortComments(comments: Comment[]): Comment[] {
  return [...comments].sort((a, b) => {
    if (a.parentId !== b.parentId) return a.parentId ? 1 : -1;
    return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  });
}

function upsertComment(list: Comment[], comment: Comment): Comment[] {
  return sortComments([...list.filter((item) => item.id !== comment.id), normalizeComment(comment)]);
}

function formatRelativeTime(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderCommentContent(
  content: string,
  mentionIds: string[] | undefined,
  membersById: Map<string, string>
): ReactNode {
  const names = [...new Set((mentionIds ?? []).map((id) => membersById.get(id)).filter(Boolean))] as string[];
  if (names.length === 0) return content;

  const pattern = new RegExp(
    `(@(?:${names.sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')}))(?=$|[\\s.,!?;:)])`,
    'g'
  );
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let matchIndex = 0;
  for (const match of content.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) nodes.push(content.slice(lastIndex, index));
    nodes.push(
      <mark className="comment-mention" key={`mention-${matchIndex}`}>
        {match[0]}
      </mark>
    );
    matchIndex += 1;
    lastIndex = index + match[0].length;
  }
  if (lastIndex < content.length) nodes.push(content.slice(lastIndex));
  return nodes;
}

function CommentComposer({
  members,
  placeholder,
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus = false
}: {
  members: WorkspaceMember[];
  placeholder: string;
  submitLabel: string;
  onSubmit: (content: string, mentions: string[]) => Promise<boolean>;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const [pickedMentions, setPickedMentions] = useState<string[]>([]);
  const [query, setQuery] = useState<{ start: number; term: string; index: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const listId = useRef(`mention-list-${Math.random().toString(36).slice(2)}`).current;

  const memberOptions = useMemo(() => {
    if (!query) return [];
    const needle = query.term.trim().toLowerCase();
    return members
      .filter((member) => member.user)
      .filter((member) => {
        const user = member.user!;
        return (
          !needle ||
          user.fullName.toLowerCase().includes(needle) ||
          user.email.toLowerCase().includes(needle)
        );
      })
      .slice(0, MAX_VISIBLE_MEMBERS);
  }, [members, query]);

  const mentionId = (index: number) => `${listId}-option-${index}`;

  function detectQuery(value: string, caret: number) {
    const before = value.slice(0, caret);
    const match = /(?:^|\s)@([^\s@]*)$/.exec(before);
    if (!match) {
      setQuery(null);
      return;
    }
    const term = match[1];
    setQuery({ start: caret - term.length - 1, term, index: 0 });
  }

  function chooseMember(member: WorkspaceMember) {
    if (!member.user || !query) return;
    const textarea = textareaRef.current;
    const caret = textarea?.selectionStart ?? text.length;
    const inserted = `@${member.user.fullName} `;
    const next = `${text.slice(0, query.start)}${inserted}${text.slice(caret)}`;
    setText(next);
    setPickedMentions((current) =>
      current.includes(member.user!.id) ? current : [...current, member.user!.id]
    );
    setQuery(null);
    const caretAfter = query.start + inserted.length;
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(caretAfter, caretAfter);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (query && memberOptions.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setQuery((current) =>
          current
            ? {
                ...current,
                index:
                  (current.index + (event.key === 'ArrowDown' ? 1 : memberOptions.length - 1)) %
                  memberOptions.length
              }
            : current
        );
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const option = memberOptions[query.index % memberOptions.length];
        if (option) chooseMember(option);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setQuery(null);
        return;
      }
    }
    if (event.key === 'Escape' && onCancel) {
      event.preventDefault();
      onCancel();
    }
  }

  async function submit() {
    const content = text.trim();
    if (!content || busy) return;
    const membersById = new Map(members.filter((m) => m.user).map((m) => [m.user!.id, m.user!.fullName]));
    const mentions = pickedMentions.filter((id) => {
      const name = membersById.get(id);
      return !!name && content.includes(`@${name}`);
    });
    setBusy(true);
    const ok = await onSubmit(content, mentions);
    setBusy(false);
    if (ok) {
      setText('');
      setPickedMentions([]);
      setQuery(null);
    }
  }

  return (
    <div className="comment-composer">
      <label className="sr-only" htmlFor={`${listId}-input`}>
        {placeholder}
      </label>
      <textarea
        id={`${listId}-input`}
        ref={textareaRef}
        rows={2}
        value={text}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-autocomplete={query ? 'list' : undefined}
        aria-controls={query ? listId : undefined}
        aria-activedescendant={query ? mentionId(query.index) : undefined}
        onChange={(event) => {
          const value = event.target.value;
          setText(value);
          detectQuery(value, event.target.selectionStart ?? value.length);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setQuery(null)}
      />
      {query && memberOptions.length > 0 && (
        <ul className="mention-picker" id={listId} role="listbox" aria-label="Workspace members">
          {memberOptions.map((member, index) => {
            const person = member.user!;
            return (
              <li
                key={person.id}
                id={mentionId(index)}
                role="option"
                aria-selected={query.index === index}
                className={query.index === index ? 'on' : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => chooseMember(member)}
              >
                <span className="mini-av" aria-hidden="true" style={{ borderColor: person.color }}>
                  {person.fullName.slice(0, 1).toUpperCase()}
                </span>
                <span>
                  <b>{person.fullName}</b>
                  <small>{person.email}</small>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="comment-composer-actions">
        {onCancel && (
          <button type="button" className="link" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button
          type="button"
          className="btn orange small"
          disabled={busy || !text.trim()}
          onClick={() => void submit()}
        >
          {busy ? 'Sending…' : submitLabel}
        </button>
      </div>
    </div>
  );
}

export interface CommentsPanelProps {
  pageId: string;
  workspace: Workspace;
  user: UserSummary;
  socket: Socket;
  canWrite: boolean;
  activeBlockId: string | null;
  onActiveBlockChange: (blockId: string | null) => void;
  onClose: () => void;
  onFocusBlock: (blockId: string) => void;
  initialCommentId?: string | null;
  onMetaChange?: (meta: PageCommentMeta) => void;
}

export default function CommentsPanel(props: CommentsPanelProps) {
  const {
    pageId,
    workspace,
    user,
    socket,
    canWrite,
    activeBlockId,
    onActiveBlockChange,
    onClose,
    onFocusBlock,
    initialCommentId,
    onMetaChange
  } = props;
  const notify = useToast();
  const [comments, setComments] = useState<Comment[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [showResolved, setShowResolved] = useState(false);
  const [replyingTo, setReplyingTo] = useState<{ rootId: string; parentId: string; name: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const canModerate = workspace.role === 'owner' || workspace.role === 'admin';
  const handledDeepLink = useRef<string | null>(null);
  const commentsRef = useRef<Comment[]>([]);
  commentsRef.current = comments;

  const loadComments = useCallback(async () => {
    try {
      const list = await api.get<Comment[]>(`/pages/${pageId}/comments`);
      setComments(sortComments(list.map(normalizeComment)));
      setLoaded(true);
      setLoadError('');
    } catch (error) {
      setLoaded(true);
      setLoadError((error as Error).message || 'Could not load comments.');
    }
  }, [pageId]);

  useEffect(() => {
    setLoaded(false);
    setComments([]);
    void loadComments();
    api.get<Block[]>(`/pages/${pageId}/blocks`).then(
      (list) => setBlocks(list),
      () => setBlocks([])
    );
  }, [pageId, loadComments]);

  useEffect(() => {
    api
      .list<WorkspaceMember>(`/workspaces/${workspace.id}/members`)
      .then(setMembers, () => setMembers([]));
  }, [workspace.id]);

  useEffect(() => {
    const isThisPage = (event: { pageId?: string }) => !event.pageId || event.pageId === pageId;
    const handlers: Record<string, (event: any) => void> = {
      'server:comment_created': (event) => {
        if (!isThisPage(event) || !event.comment) return;
        setComments((list) => upsertComment(list, event.comment));
      },
      'server:comment_updated': (event) => {
        if (!isThisPage(event) || !event.comment) return;
        setComments((list) => upsertComment(list, event.comment));
      },
      'server:comment_deleted': (event) => {
        if (!isThisPage(event) || !event.commentId) return;
        setComments((list) => list.filter((comment) => comment.id !== event.commentId));
      },
      connect: () => {
        void loadComments();
      }
    };
    for (const [name, handler] of Object.entries(handlers)) socket.on(name, handler);
    return () => {
      for (const [name, handler] of Object.entries(handlers)) socket.off(name, handler);
    };
  }, [socket, pageId, loadComments]);

  const membersById = useMemo(
    () => new Map(members.filter((member) => member.user).map((member) => [member.user!.id, member.user!.fullName])),
    [members]
  );

  const blockById = useMemo(() => new Map(blocks.map((block) => [block.id, block])), [blocks]);
  const blockOrder = useMemo(
    () => new Map(blocks.map((block, index) => [block.id, index])),
    [blocks]
  );

  const roots = useMemo(() => comments.filter((comment) => !comment.parentId), [comments]);
  const repliesByRoot = useMemo(() => {
    const map = new Map<string, Comment[]>();
    for (const comment of comments) {
      if (!comment.parentId) continue;
      const list = map.get(comment.parentId) ?? [];
      list.push(comment);
      map.set(comment.parentId, list);
    }
    return map;
  }, [comments]);

  const unresolvedThreads = useMemo(
    () => roots.filter((root) => !root.isResolved).length,
    [roots]
  );
  const totalComments = comments.length;

  useEffect(() => {
    onMetaChange?.({ unresolvedThreads, total: totalComments });
  }, [onMetaChange, unresolvedThreads, totalComments]);

  const visibleRoots = useMemo(() => {
    const filtered = roots.filter((root) => {
      if (activeBlockId && root.blockId !== activeBlockId) return false;
      if (!showResolved && root.isResolved) return false;
      return true;
    });
    return filtered.sort((a, b) => {
      const orderA = blockOrder.get(a.blockId) ?? Number.MAX_SAFE_INTEGER;
      const orderB = blockOrder.get(b.blockId) ?? Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [roots, activeBlockId, showResolved, blockOrder]);

  useEffect(() => {
    if (!initialCommentId || handledDeepLink.current === initialCommentId) return;
    const target = comments.find((comment) => comment.id === initialCommentId);
    if (!target) return;
    handledDeepLink.current = initialCommentId;
    if (target.parentId) {
      const root = comments.find((comment) => comment.id === target.parentId);
      if (root) {
        setShowResolved((current) => current || root.isResolved);
        onActiveBlockChange(root.blockId);
        onFocusBlock(root.blockId);
      }
    } else {
      setShowResolved((current) => current || target.isResolved);
      onActiveBlockChange(target.blockId);
      onFocusBlock(target.blockId);
    }
    requestAnimationFrame(() => {
      const element = document.getElementById(`comment-${initialCommentId}`);
      element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      element?.classList.add('comment-flash');
      setTimeout(() => element?.classList.remove('comment-flash'), 1500);
    });
  }, [initialCommentId, comments, onActiveBlockChange, onFocusBlock]);

  function blockPreview(blockId: string): string {
    const block = blockById.get(blockId);
    if (!block) return 'Block';
    if (block.type === 'divider') return 'Divider';
    const preview = block.content.replace(/\s+/g, ' ').trim();
    if (!preview) return TYPE_LABELS[block.type] ?? 'Block';
    return preview.length > 64 ? `${preview.slice(0, 61)}…` : preview;
  }

  async function createComment(
    blockId: string,
    content: string,
    mentions: string[],
    parentId: string | null
  ): Promise<boolean> {
    const tempId = `temp-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const optimistic: Comment = {
      id: tempId,
      blockId,
      pageId,
      workspaceId: workspace.id,
      authorId: user.id,
      author: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        avatarUrl: user.avatarUrl ?? null,
        color: user.color
      },
      content,
      isResolved: false,
      resolvedBy: null,
      parentId,
      mentions,
      createdAt: now,
      updatedAt: now
    };
    setComments((list) => sortComments([...list, optimistic]));
    try {
      const created = await api.post<Comment>(`/blocks/${blockId}/comments`, {
        content,
        mentions,
        ...(parentId ? { parentId } : {})
      });
      setComments((list) =>
        upsertComment(
          list.filter((comment) => comment.id !== tempId),
          created
        )
      );
      return true;
    } catch (error) {
      setComments((list) => list.filter((comment) => comment.id !== tempId));
      notify((error as Error).message || 'Could not post the comment.', { tone: 'error' });
      return false;
    }
  }

  async function updateCommentText(comment: Comment, text: string): Promise<void> {
    const previous = comment;
    setComments((list) =>
      list.map((item) =>
        item.id === comment.id ? { ...item, content: text, updatedAt: new Date().toISOString() } : item
      )
    );
    setEditing(null);
    try {
      const updated = await api.patch<Comment>(`/comments/${comment.id}`, { content: text });
      setComments((list) => upsertComment(list, updated));
    } catch (error) {
      setComments((list) => list.map((item) => (item.id === previous.id ? previous : item)));
      notify((error as Error).message || 'Could not update the comment.', { tone: 'error' });
    }
  }

  async function toggleResolved(root: Comment): Promise<void> {
    const nextResolved = !root.isResolved;
    const optimistic: Comment = {
      ...root,
      isResolved: nextResolved,
      resolvedBy: nextResolved ? user.id : null,
      updatedAt: new Date().toISOString()
    };
    setComments((list) =>
      list.map((item) => (item.id === root.id ? optimistic : item))
    );
    try {
      const updated = await api.patch<Comment>(`/comments/${root.id}`, {
        isResolved: nextResolved
      });
      setComments((list) => upsertComment(list, updated));
    } catch (error) {
      setComments((list) => list.map((item) => (item.id === root.id ? root : item)));
      notify((error as Error).message || 'Could not update the thread.', { tone: 'error' });
    }
  }

  async function deleteComment(comment: Comment, isRoot: boolean): Promise<void> {
    const replies = isRoot ? repliesByRoot.get(comment.id) ?? [] : [];
    if (isRoot && replies.length > 0 && !window.confirm('Delete this thread and its replies?')) {
      return;
    }
    const removed = [comment, ...replies];
    const removedIds = new Set(removed.map((item) => item.id));
    setComments((list) => list.filter((item) => !removedIds.has(item.id)));
    if (replyingTo?.rootId === comment.id) setReplyingTo(null);
    try {
      await api.del(`/comments/${comment.id}`);
    } catch (error) {
      setComments((list) => sortComments([...list.filter((item) => !removedIds.has(item.id)), ...removed]));
      notify((error as Error).message || 'Could not delete the comment.', { tone: 'error' });
    }
  }

  function renderCommentItem(comment: Comment, root: Comment, isRoot: boolean) {
    const author = comment.author;
    const authorName = author?.fullName || 'Workspace member';
    const canEdit = canWrite && comment.authorId === user.id;
    const canDelete = canWrite && (comment.authorId === user.id || canModerate);
    const isEditing = editing?.id === comment.id;
    const contentNode = renderCommentContent(comment.content, comment.mentions, membersById);
    return (
      <article
        key={comment.id}
        id={`comment-${comment.id}`}
        className={`comment-item${isRoot ? ' comment-root' : ' comment-reply'}${comment.isResolved ? ' is-resolved' : ''}`}
      >
        <div className="comment-meta">
          <span
            className="comment-av"
            aria-hidden="true"
            style={{ borderColor: author?.color || '#948372' }}
          >
            {authorName.slice(0, 1).toUpperCase()}
          </span>
          <span>
            <b>{authorName}</b>
            {comment.authorId === user.id && <small> (you)</small>}
            <time dateTime={comment.createdAt}>{formatRelativeTime(comment.createdAt)}</time>
          </span>
        </div>
        {isEditing ? (
          <form
            className="comment-edit"
            onSubmit={(event) => {
              event.preventDefault();
              const text = editing.text.trim();
              if (text && text !== comment.content) void updateCommentText(comment, text);
              else setEditing(null);
            }}
          >
            <label className="sr-only" htmlFor={`edit-${comment.id}`}>
              Edit comment
            </label>
            <textarea
              id={`edit-${comment.id}`}
              rows={2}
              value={editing.text}
              autoFocus
              onChange={(event) => setEditing({ id: comment.id, text: event.target.value })}
            />
            <div className="comment-actions">
              <button type="submit" className="btn orange small" disabled={!editing.text.trim()}>
                Save
              </button>
              <button type="button" className="link" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <p className="comment-content">{contentNode}</p>
        )}
        {!isEditing && (canWrite || canEdit || canDelete) && (
          <div className="comment-actions">
            {isRoot && canWrite && (
              <button
                type="button"
                className="link"
                onClick={() => void toggleResolved(root)}
                aria-label={root.isResolved ? 'Reopen thread' : 'Resolve thread'}
              >
                {root.isResolved ? 'Reopen' : 'Resolve'}
              </button>
            )}
            {canWrite && (
              <button
                type="button"
                className="link"
                onClick={() =>
                  setReplyingTo({
                    rootId: root.id,
                    parentId: comment.id,
                    name: authorName
                  })
                }
              >
                Reply
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="link"
                onClick={() => setEditing({ id: comment.id, text: comment.content })}
              >
                Edit
              </button>
            )}
            {canDelete && (
              <button type="button" className="link danger" onClick={() => void deleteComment(comment, isRoot)}>
                Delete
              </button>
            )}
          </div>
        )}
      </article>
    );
  }

  return (
    <aside className="comments-panel" id="comments-panel" aria-label="Comments">
      <header className="comments-head">
        <div>
          <h2>Comments</h2>
          <p className="comments-status" role="status">
            {unresolvedThreads === 0
              ? 'No open threads'
              : `${unresolvedThreads} open ${unresolvedThreads === 1 ? 'thread' : 'threads'}`}
          </p>
        </div>
        <button type="button" className="icon-button" aria-label="Close comments" onClick={onClose}>
          <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="m6 6 12 12 M18 6 6 18" />
          </svg>
        </button>
      </header>

      <div className="comments-controls">
        <label className="comments-check">
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(event) => setShowResolved(event.target.checked)}
          />
          Show resolved
        </label>
        {activeBlockId && (
          <button
            type="button"
            className="link"
            onClick={() => {
              onActiveBlockChange(null);
              setReplyingTo(null);
            }}
          >
            Show all blocks
          </button>
        )}
      </div>

      <div className="comments-body">
        {activeBlockId && (
          <section className="comment-block-context" aria-label="Selected block">
            <p className="comment-block-label">
              <span>Block</span>
              <b>{blockPreview(activeBlockId)}</b>
            </p>
            <button type="button" className="link" onClick={() => onFocusBlock(activeBlockId)}>
              Jump to block
            </button>
          </section>
        )}

        {activeBlockId && canWrite && (
          <section className="comment-new" aria-label="New comment">
            <h3>Start a thread</h3>
            <CommentComposer
              members={members}
              placeholder="Write a comment… type @ to mention a member"
              submitLabel="Comment"
              onSubmit={(content, mentions) => createComment(activeBlockId, content, mentions, null)}
            />
          </section>
        )}

        {!canWrite && (
          <p className="comments-readonly">You have read-only access to comments in this workspace.</p>
        )}

        {loadError && (
          <div className="comments-error" role="alert">
            <p>{loadError}</p>
            <button type="button" className="btn ghost small" onClick={() => void loadComments()}>
              Retry
            </button>
          </div>
        )}

        {!loaded ? (
          <p className="dim" role="status">
            Loading comments…
          </p>
        ) : visibleRoots.length === 0 && !(activeBlockId && canWrite) ? (
          <div className="comments-empty" role="status">
            <p className="comments-empty-title">
              {activeBlockId ? 'No comments on this block yet.' : showResolved ? 'No threads yet.' : 'No open threads.'}
            </p>
            <p className="dim">
              {activeBlockId
                ? 'Be the first to start a discussion.'
                : 'Hover a block and choose the comment icon, or pick a thread from the list.'}
            </p>
          </div>
        ) : (
          <div className="comment-threads">
            {visibleRoots.map((root) => {
              const replies = repliesByRoot.get(root.id) ?? [];
              const isReplying = replyingTo?.rootId === root.id;
              return (
                <section
                  key={root.id}
                  className={`comment-thread${root.isResolved ? ' is-resolved' : ''}`}
                  aria-label={`Thread on ${blockPreview(root.blockId)}`}
                >
                  {!activeBlockId && (
                    <button
                      type="button"
                      className="comment-thread-block"
                      onClick={() => {
                        onActiveBlockChange(root.blockId);
                        onFocusBlock(root.blockId);
                      }}
                    >
                      <span>On</span>
                      <b>{blockPreview(root.blockId)}</b>
                    </button>
                  )}
                  {renderCommentItem(root, root, true)}
                  {replies.length > 0 && (
                    <div className="comment-replies">
                      {replies.map((reply) => renderCommentItem(reply, root, false))}
                    </div>
                  )}
                  {isReplying && replyingTo && (
                    <div className="comment-reply-box">
                      <CommentComposer
                        members={members}
                        placeholder={`Reply to ${replyingTo.name}… type @ to mention a member`}
                        submitLabel={replyingTo.parentId === root.id && replies.length === 0 ? 'Reply' : 'Reply'}
                        autoFocus
                        onCancel={() => setReplyingTo(null)}
                        onSubmit={(content, mentions) =>
                          createComment(root.blockId, content, mentions, replyingTo.parentId)
                        }
                      />
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}

export function readCommentDeepLink(): { blockId: string | null; commentId: string | null } {
  const queryIndex = location.hash.indexOf('?');
  if (queryIndex === -1) return { blockId: null, commentId: null };
  const params = new URLSearchParams(location.hash.slice(queryIndex + 1));
  return {
    blockId: params.get('block') || null,
    commentId: params.get('comment') || null
  };
}
