import { useCallback, useEffect, useRef, useState } from 'react';
import type { Notification } from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api } from './api';
import { EmptyState, Skeleton, useToast } from './appShell';
import './notifications.css';

const NOTIFICATION_TYPE_LABELS: Record<Notification['type'], string> = {
  mention: 'Mention',
  comment: 'Comment',
  invite: 'Invite',
  permission_change: 'Role change'
};

function formatNotificationTime(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

export interface NotificationsController {
  items: Notification[];
  unreadCount: number;
  unreadOnly: boolean;
  setUnreadOnly: (value: boolean) => void;
  loading: boolean;
  error: string;
  hasMore: boolean;
  refresh: () => void;
  loadMore: () => void;
  markRead: (notification: Notification) => Promise<void>;
  markAllRead: () => Promise<void>;
}

export function useNotifications(socket: Socket | null): NotificationsController {
  const notify = useToast();
  const [items, setItems] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadOnly, setUnreadOnlyState] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const requestSeq = useRef(0);

  const load = useCallback(async (targetPage: number, replace: boolean, filter: boolean) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError('');
    try {
      const response = await api.getWithMeta<
        Notification[],
        { unreadCount?: number; hasMore?: boolean }
      >(`/notifications?page=${targetPage}&limit=20&unreadOnly=${filter}`);
      if (seq !== requestSeq.current) return;
      setItems((current) => {
        if (replace) return response.data;
        const incomingIds = new Set(response.data.map((item) => item.id));
        return [...current.filter((item) => !incomingIds.has(item.id)), ...response.data];
      });
      setUnreadCount(response.meta?.unreadCount ?? 0);
      setHasMore(Boolean(response.meta?.hasMore));
      setPage(targetPage);
    } catch (loadError) {
      if (seq === requestSeq.current) {
        setError((loadError as Error).message || 'Could not load notifications.');
      }
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(1, true, unreadOnly);
  }, [unreadOnly, load]);

  useEffect(() => {
    if (!socket) return;
    const onNotification = (event: { notification?: Notification }) => {
      const incoming = event?.notification;
      if (!incoming) return;
      setItems((current) =>
        current.some((item) => item.id === incoming.id) ? current : [incoming, ...current]
      );
      if (!incoming.isRead) setUnreadCount((count) => count + 1);
    };
    const onConnect = () => {
      void load(1, true, unreadOnly);
    };
    socket.on('server:notification', onNotification);
    socket.on('connect', onConnect);
    return () => {
      socket.off('server:notification', onNotification);
      socket.off('connect', onConnect);
    };
  }, [socket, unreadOnly, load]);

  const markRead = useCallback(
    async (notification: Notification): Promise<void> => {
      if (notification.isRead) return;
      const previous = notification;
      setItems((current) => {
        if (unreadOnly) return current.filter((item) => item.id !== notification.id);
        return current.map((item) => (item.id === notification.id ? { ...item, isRead: true } : item));
      });
      setUnreadCount((count) => Math.max(0, count - 1));
      try {
        await api.patch(`/notifications/${notification.id}/read`);
      } catch (markError) {
        setItems((current) =>
          current.some((item) => item.id === previous.id)
            ? current.map((item) => (item.id === previous.id ? previous : item))
            : [previous, ...current]
        );
        setUnreadCount((count) => count + 1);
        notify((markError as Error).message || 'Could not mark the notification as read.', {
          tone: 'error'
        });
      }
    },
    [unreadOnly, notify]
  );

  const markAllRead = useCallback(async (): Promise<void> => {
    const previousItems = items;
    const previousUnread = unreadCount;
    setItems((current) =>
      unreadOnly ? [] : current.map((item) => (item.isRead ? item : { ...item, isRead: true }))
    );
    setUnreadCount(0);
    try {
      await api.post('/notifications/read-all');
    } catch (markError) {
      setItems(previousItems);
      setUnreadCount(previousUnread);
      notify((markError as Error).message || 'Could not mark notifications as read.', {
        tone: 'error'
      });
    }
  }, [items, unreadCount, unreadOnly, notify]);

  const setUnreadOnly = useCallback((value: boolean) => {
    setUnreadOnlyState(value);
  }, []);

  const refresh = useCallback(() => {
    void load(1, true, unreadOnly);
  }, [load, unreadOnly]);

  const loadMore = useCallback(() => {
    if (!hasMore || loading) return;
    void load(page + 1, false, unreadOnly);
  }, [hasMore, loading, page, load, unreadOnly]);

  return {
    items,
    unreadCount,
    unreadOnly,
    setUnreadOnly,
    loading,
    error,
    hasMore,
    refresh,
    loadMore,
    markRead,
    markAllRead
  };
}

function NotificationItem({
  notification,
  onOpen,
  onMarkRead,
  showMarkRead
}: {
  notification: Notification;
  onOpen: (notification: Notification) => void;
  onMarkRead: (notification: Notification) => void;
  showMarkRead: boolean;
}) {
  const unread = !notification.isRead;
  const category = NOTIFICATION_TYPE_LABELS[notification.type] ?? notification.type;
  return (
    <li className={`notif-item${unread ? ' is-unread' : ''}`}>
      <button
        type="button"
        className="notif-main"
        onClick={() => onOpen(notification)}
        aria-label={`${category}: ${notification.message}`}
      >
        <span className="notif-dot" aria-hidden="true" />
        <span className="notif-text">
          <b>{notification.message}</b>
          <small>
            {category} · <time dateTime={notification.createdAt}>{formatNotificationTime(notification.createdAt)}</time>
          </small>
        </span>
      </button>
      {showMarkRead && unread && (
        <button
          type="button"
          className="link"
          onClick={(event) => {
            event.stopPropagation();
            onMarkRead(notification);
          }}
        >
          Mark read
        </button>
      )}
    </li>
  );
}

export function NotificationsBell({
  controller,
  onOpen,
  onViewAll
}: {
  controller: NotificationsController;
  onOpen: (notification: Notification) => void;
  onViewAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    addEventListener('keydown', onKeyDown);
    addEventListener('pointerdown', onPointerDown);
    return () => {
      removeEventListener('keydown', onKeyDown);
      removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const preview = controller.items.slice(0, 6);
  const label =
    controller.unreadCount > 0
      ? `Notifications, ${controller.unreadCount} unread`
      : 'Notifications';

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="icon-button notif-bell"
        aria-label={label}
        title={label}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="notification-dropdown"
        onClick={() => setOpen((current) => !current)}
      >
        <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 16V10a6 6 0 0 1 12 0v6l2 2H4z M10 20a2 2 0 0 0 4 0" />
        </svg>
        {controller.unreadCount > 0 && (
          <span className="count-badge notif-badge" aria-hidden="true">
            {controller.unreadCount > 99 ? '99+' : controller.unreadCount}
          </span>
        )}
      </button>
      {open && (
        <div className="notif-dropdown" id="notification-dropdown" role="region" aria-label="Notifications">
          <div className="notif-head">
            <b>Notifications</b>
            <div className="notif-head-actions">
              <button
                type="button"
                className="link"
                disabled={controller.unreadCount === 0}
                onClick={() => void controller.markAllRead()}
              >
                Mark all read
              </button>
              <button
                type="button"
                className="icon-button notif-close"
                aria-label="Close notifications"
                onClick={() => {
                  setOpen(false);
                  buttonRef.current?.focus();
                }}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          </div>
          {controller.error ? (
            <div className="notif-error" role="alert">
              <p>{controller.error}</p>
              <button type="button" className="link" onClick={controller.refresh}>
                Retry
              </button>
            </div>
          ) : controller.loading && !controller.items.length ? (
            <Skeleton label="Loading notifications..." lines={2} />
          ) : preview.length ? (
            <ul className="notif-list">
              {preview.map((notification) => (
                <NotificationItem
                  key={notification.id}
                  notification={notification}
                  onOpen={(item) => {
                    setOpen(false);
                    onOpen(item);
                  }}
                  onMarkRead={(item) => void controller.markRead(item)}
                  showMarkRead={false}
                />
              ))}
            </ul>
          ) : (
            <EmptyState title="You're all caught up." description="New mentions and replies will appear here." />
          )}
          <button
            type="button"
            className="btn ghost small notif-view-all"
            onClick={() => {
              setOpen(false);
              onViewAll();
            }}
          >
            View all notifications
          </button>
        </div>
      )}
    </div>
  );
}

export function NotificationsPage({
  controller,
  onOpen
}: {
  controller: NotificationsController;
  onOpen: (notification: Notification) => void;
}) {
  return (
    <section className="dash notifications-page">
      <p className="eyebrow">Inbox</p>
      <h1 className="display">Notifications</h1>
      <p className="lede">Mentions, replies, invites, and role changes, all in one place.</p>
      <div className="notif-page-controls">
        <label className="comments-check">
          <input
            type="checkbox"
            checked={controller.unreadOnly}
            onChange={(event) => controller.setUnreadOnly(event.target.checked)}
          />
          Unread only
        </label>
        <div className="notif-page-actions">
          <button
            type="button"
            className="btn ghost small"
            disabled={controller.loading}
            onClick={controller.refresh}
          >
            {controller.loading ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            type="button"
            className="btn dark small"
            disabled={controller.unreadCount === 0}
            onClick={() => void controller.markAllRead()}
          >
            Mark all read
          </button>
        </div>
      </div>
      {controller.error ? (
        <div className="notif-error" role="alert">
          <p>{controller.error}</p>
          <button type="button" className="btn ghost small" onClick={controller.refresh}>
            Retry
          </button>
        </div>
      ) : controller.loading && !controller.items.length ? (
        <Skeleton label="Loading notifications..." lines={5} />
      ) : controller.items.length ? (
        <>
          <ul className="notif-list notif-page-list">
            {controller.items.map((notification) => (
              <NotificationItem
                key={notification.id}
                notification={notification}
                onOpen={onOpen}
                onMarkRead={(item) => void controller.markRead(item)}
                showMarkRead
              />
            ))}
          </ul>
          {controller.hasMore && (
            <button
              type="button"
              className="btn ghost notif-load-more"
              disabled={controller.loading}
              onClick={controller.loadMore}
            >
              {controller.loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      ) : (
        <EmptyState
          title={controller.unreadOnly ? 'No unread notifications.' : 'No notifications yet.'}
          description={
            controller.unreadOnly
              ? 'Turn off the unread filter to see earlier notifications.'
              : 'Mentions and replies in comments will show up here.'
          }
        />
      )}
    </section>
  );
}
