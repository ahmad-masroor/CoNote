import { io, type Socket } from 'socket.io-client';
import type { PaginationMeta } from '@conote/contracts';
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
async function rawFetch(path: string, opts: RequestInit = {}, retry = true): Promise<Response> {
  const res = await fetch(`${ORIGIN}/api/v1${path}`, {
    ...opts,
    credentials: 'include',
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers as Record<string, string> | undefined),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    }
  });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refresh()) return rawFetch(path, opts, false);
    lost();
  }
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    throw Object.assign(new Error(json?.error?.message || 'Something went wrong'), {
      code: json?.error?.code,
      details: json?.error?.details,
      status: res.status
    });
  }
  return res;
}

export async function downloadFile(path: string): Promise<{ blob: Blob; fileName: string | null }> {
  const res = await rawFetch(path);
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  return { blob: await res.blob(), fileName: match?.[1]?.trim() || null };
}

export const serverReachable = () => fetch(`${ORIGIN}/health`, { cache: 'no-store' }).then(() => true, () => false);

export const googleSignInUrl = (returnTo: string) => `${ORIGIN}/api/v1/auth/google?returnTo=${encodeURIComponent(returnTo)}`;

export function refresh() {
  refreshing ||= call('/auth/refresh', { method: 'POST' }, false)
    .then(j => { setSession(j.data.accessToken); return j.data; })
    .catch(() => null).finally(() => (refreshing = null));
  return refreshing;
}
const send = (method: string) => <T = any>(path: string, body?: unknown): Promise<T> => call(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }).then(j => j.data);
export const api = {
  get: <T = any>(p: string): Promise<T> => call(p).then(j => j.data),
  getWithMeta: <T = any, M = any>(p: string): Promise<{ data: T; meta: M }> => call(p).then(j => ({ data: j.data, meta: j.meta as M })),
  async list<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    const separator = path.includes('?') ? '&' : '?';
    for (let page = 1; ; page++) {
      const { data, meta }: { data: T[]; meta: PaginationMeta } = await call(`${path}${separator}limit=100&page=${page}`);
      items.push(...data);
      if (!meta?.hasMore) return items;
    }
  },
  post: send('POST'), put: send('PUT'), patch: send('PATCH'), del: send('DELETE')
};
export function connectSocket() {
  if (socket) return socket;
  const client = io(ORIGIN, { auth: cb => cb({ token }), withCredentials: true });
  socket = client;
  let refreshedHandshake = false;
  const reconnect = async () => {
    const session = await refresh();
    if (socket !== client) return;
    if (session) client.disconnect().connect();
    else lost();
  };
  client.on('server:error', e => { if (e?.code === 'TOKEN_EXPIRED') void reconnect(); });
  client.on('connect', () => { refreshedHandshake = false; });
  client.on('connect_error', error => {
    if (error.message !== 'Unauthorized' || refreshedHandshake) return;
    refreshedHandshake = true;
    void reconnect();
  });
  return client;
}
export function closeSocket() { socket?.disconnect(); socket = null; }

export async function uploadZip(workspaceId: string, file: File): Promise<import('@conote/contracts').ZipImportReport> {
  const response = await rawFetch(`/workspaces/${workspaceId}/import-zip`, {
    method: 'POST', body: file, headers: { 'Content-Type': 'application/zip' }
  });
  return (await response.json()).data;
}

export async function uploadFile(pageId:string,file:File):Promise<import('@conote/contracts').Attachment>{
  if(file.size>5*1024*1024)throw new Error('Choose a file up to 5 MB.');
  const response=await rawFetch('/pages/'+pageId+'/files',{
    method:'POST',body:file,headers:{'Content-Type':'application/octet-stream'}
  });
  return (await response.json()).data;
}
