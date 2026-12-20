import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode
} from 'react';
import { dismissToast, enqueueToast, type ToastItem, type ToastTone } from './toastQueue';

export function EmptyState({ title, description, action }: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state" role="status">
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  );
}

export function Skeleton({ lines = 3, label = 'Loading' }: { lines?: number; label?: string }) {
  const count = Math.max(1, Math.min(lines, 8));
  return (
    <div className="skeleton-block" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className="skeleton-line"
          aria-hidden="true"
          style={{ inlineSize: index === count - 1 ? '62%' : index % 3 === 1 ? '86%' : '100%' }}
        />
      ))}
    </div>
  );
}

export type ToastOptions = {
  tone?: ToastTone;
  durationMs?: number;
};

export type Notify = (message: string, options?: ToastOptions) => void;

const ToastContext = createContext<Notify>(() => undefined);

export function useToast(): Notify {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((current) => dismissToast(current, id));
  }, []);

  const notify = useCallback<Notify>((message, options) => {
    const text = message.trim();
    if (!text) return;
    const item: ToastItem = {
      id: crypto.randomUUID(),
      message: text,
      tone: options?.tone ?? 'info'
    };
    setToasts((current) => {
      const next = enqueueToast(current, item);
      for (const dropped of current.filter((toast) => !next.some((kept) => kept.id === toast.id))) {
        const timer = timers.current.get(dropped.id);
        if (timer) {
          clearTimeout(timer);
          timers.current.delete(dropped.id);
        }
      }
      return next;
    });
    const durationMs = Math.max(1500, options?.durationMs ?? 4500);
    timers.current.set(item.id, setTimeout(() => dismiss(item.id), durationMs));
  }, [dismiss]);

  useEffect(() => () => {
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
  }, []);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`toast${toast.tone === 'error' ? ' toast-error' : ''}`}
            role={toast.tone === 'error' ? 'alert' : 'status'}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              className="toast-dismiss"
              aria-label="Dismiss notification"
              onClick={() => dismiss(toast.id)}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

interface ErrorBoundaryState {
  failed: boolean;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('CoNote UI crashed', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="land">
        <section>
          <p className="brand"><span className="logo" aria-hidden="true">c.</span> CoNote</p>
          <p className="eyebrow">Unexpected error</p>
          <h1 className="display">Something went <i>wrong.</i></h1>
          <p className="lede" role="alert">The interface hit an unexpected error. Your saved notes are safe.</p>
          <div className="save-actions">
            <button type="button" className="btn dark" onClick={() => this.setState({ failed: false })}>Try again</button>
            <button type="button" className="btn ghost" onClick={() => window.location.reload()}>Reload CoNote</button>
          </div>
        </section>
      </main>
    );
  }
}
