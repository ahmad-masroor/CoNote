import { io, type Socket } from 'socket.io-client';
const ORIGIN = import.meta.env.VITE_API_URL || 'http://localhost:5000';
export const YJS_WS_URL = `${ORIGIN.replace(/^http/, 'ws')}/yjs`;
let token: string | null = null, lost: () => void = () => {}, socket: Socket | null = null, refreshing: Promise<any> | null = null;
export const onAuthLost = (f: () => void) => (lost = f);
export function setSession(t: string | null) {
  token = t;
  if (socket?.connected && t) socket.emit('client:reauth', { token: t });
}
async function call(path: string, opts: RequestInit = {}, retry = true): Promise<any> {
  const res = await fetch(`${ORIGIN}/api/v1${path}`, {
    ...opts, credentials: 'include',
    headers: { ...(opts.body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) }
  });
  const json = await res.json().catch(() => null);
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refresh()) return call(path, opts, false);
    lost();
  }
  if (!res.ok) throw Object.assign(new Error(json?.error?.message || 'Something went wrong'), { code: json?.error?.code, details: json?.error?.details, status: res.status });
  return json;
}
export function refresh() {
  refreshing ||= call('/auth/refresh', { method: 'POST' }, false)
    .then(j => { setSession(j.data.accessToken); return j.data; })
    .catch(() => null).finally(() => (refreshing = null));
  return refreshing;
}
const send = (method: string) => <T = any>(path: string, body?: unknown): Promise<T> => call(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }).then(j => j.data);
export const api = { get: <T = any>(p: string): Promise<T> => call(p).then(j => j.data), post: send('POST'), patch: send('PATCH'), del: send('DELETE') };
export function connectSocket() {
  if (socket) return socket;
  socket = io(ORIGIN, { auth: cb => cb({ token }), withCredentials: true });
  socket.on('server:error', async e => { if (e?.code === 'TOKEN_EXPIRED' && (await refresh())) socket.disconnect().connect(); });
  return socket;
}
export const getSocket = () => socket;
export function closeSocket() { socket?.disconnect(); socket = null; }
