export type RouteName =
  | 'overview'
  | 'page'
  | 'database'
  | 'databaseRow'
  | 'databaseView'
  | 'import'
  | 'members'
  | 'trash'
  | 'notifications'
  | 'settings'
  | 'activity'
  | 'board'
  | 'invite'
  | 'publicShare'
  | 'notFound';

export interface RouteMatch {
  name: RouteName;
  path: string;
  title: string;
  params: Readonly<Record<string, string>>;
  requiresAuth: boolean;
  workspaceChrome: boolean;
}

interface RouteSpec {
  name: Exclude<RouteName, 'notFound'>;
  pattern: string;
  title: string;
  requiresAuth?: boolean;
  workspaceChrome?: boolean;
}

export const ROUTE_TABLE: readonly RouteSpec[] = [
  { name: 'overview', pattern: '/', title: 'Overview' },
  { name: 'page', pattern: '/p/:id', title: 'Note' },
  { name: 'databaseRow', pattern: '/db/:id/r/:rowId', title: 'Row' },
  { name: 'databaseView', pattern: '/db/:id/v/:viewId', title: 'Database view' },
  { name: 'database', pattern: '/db/:id', title: 'Database' },
  { name: 'import', pattern: '/import', title: 'Chat import' },
  { name: 'members', pattern: '/members', title: 'Members' },
  { name: 'trash', pattern: '/trash', title: 'Trash' },
  { name: 'notifications', pattern: '/notifications', title: 'Notifications' },
  { name: 'settings', pattern: '/settings', title: 'Settings' },
  { name: 'activity', pattern: '/activity', title: 'Activity' },
  { name: 'board', pattern: '/board', title: 'Board' },
  { name: 'invite', pattern: '/invite/:token', title: 'Invitation' },
  {
    name: 'publicShare',
    pattern: '/s/:token',
    title: 'Shared page',
    requiresAuth: false,
    workspaceChrome: false
  }
];

export function currentHashPath(): string {
  return location.hash.slice(1) || '/';
}

function normalizeHashPath(input: string): string {
  let raw = input.trim();
  if (raw.startsWith('#')) raw = raw.slice(1);
  const queryIndex = raw.indexOf('?');
  if (queryIndex !== -1) raw = raw.slice(0, queryIndex);
  if (!raw) return '/';
  if (!raw.startsWith('/')) raw = `/${raw}`;
  raw = raw.replace(/\/+$/, '');
  return raw || '/';
}

function splitPath(path: string): string[] {
  return path === '/' ? [] : path.slice(1).split('/');
}

function safeDecode(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function matchRoute(hashOrPath: string): RouteMatch {
  const path = normalizeHashPath(hashOrPath);
  const segments = splitPath(path);

  for (const spec of ROUTE_TABLE) {
    const specSegments = splitPath(spec.pattern);
    if (specSegments.length !== segments.length) continue;

    const params: Record<string, string> = {};
    let matched = true;

    for (let index = 0; index < specSegments.length; index += 1) {
      const expected = specSegments[index];
      const actual = segments[index];

      if (expected.startsWith(':')) {
        const decoded = safeDecode(actual);
        if (decoded === null) {
          matched = false;
          break;
        }
        params[expected.slice(1)] = decoded;
      } else if (expected !== actual) {
        matched = false;
        break;
      }
    }

    if (!matched) continue;

    return {
      name: spec.name,
      path,
      title: spec.title,
      params,
      requiresAuth: spec.requiresAuth ?? true,
      workspaceChrome: spec.workspaceChrome ?? true
    };
  }

  return {
    name: 'notFound',
    path,
    title: 'Page not found',
    params: {},
    requiresAuth: true,
    workspaceChrome: true
  };
}
