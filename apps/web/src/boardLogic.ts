import { BOARD_COLORS, MAX_BOARD_SECTIONS, type BoardCard, type BoardColor, type BoardLayout, type BoardPerson } from '@conote/contracts';

export const UNSORTED = 'unsorted';

export type Space = { id: string; title: string; color: BoardColor; cards: BoardCard[] };

/** Drops pages that no longer exist, so stale layouts never show or count missing cards. */
export function pruneLayout(layout: BoardLayout, cards: readonly BoardCard[]): BoardLayout {
  const known = new Set(cards.map(card => card.id));
  return { sections: layout.sections.map(section => ({ ...section, pageIds: section.pageIds.filter(id => known.has(id)) })) };
}

/** The user's spaces in order, then every page they have not placed (newest first) as "Unsorted". */
export function resolveSpaces(layout: BoardLayout, cards: readonly BoardCard[]): { spaces: Space[]; unsorted: BoardCard[] } {
  const byId = new Map(cards.map(card => [card.id, card]));
  const placed = new Set<string>();
  const spaces = layout.sections.map(section => {
    const own = section.pageIds.flatMap(id => (byId.has(id) && !placed.has(id) ? [byId.get(id)!] : []));
    own.forEach(card => placed.add(card.id));
    return { id: section.id, title: section.title, color: section.color, cards: own };
  });
  return { spaces, unsorted: cards.filter(card => !placed.has(card.id)) };
}

/** Moves a card to a space at a visible position. Moving to Unsorted just unplaces it. */
export function moveCard(layout: BoardLayout, cardId: string, targetId: string, index: number): BoardLayout {
  const sections = layout.sections.map(section => ({ ...section, pageIds: section.pageIds.filter(id => id !== cardId) }));
  if (targetId === UNSORTED) return { sections };
  return {
    sections: sections.map(section => {
      if (section.id !== targetId) return section;
      const at = Math.max(0, Math.min(index, section.pageIds.length));
      return { ...section, pageIds: [...section.pageIds.slice(0, at), cardId, ...section.pageIds.slice(at)] };
    })
  };
}

export function nextColor(layout: BoardLayout): BoardColor {
  return BOARD_COLORS[layout.sections.length % BOARD_COLORS.length];
}

export function addSpace(layout: BoardLayout, title: string, id: string): BoardLayout {
  if (layout.sections.length >= MAX_BOARD_SECTIONS) return layout;
  return { sections: [...layout.sections, { id, title: title.trim().slice(0, 60) || 'New space', color: nextColor(layout), pageIds: [] }] };
}

export function renameSpace(layout: BoardLayout, id: string, title: string): BoardLayout {
  const clean = title.trim().slice(0, 60);
  return clean ? { sections: layout.sections.map(section => (section.id === id ? { ...section, title: clean } : section)) } : layout;
}

export function recolorSpace(layout: BoardLayout, id: string, color: BoardColor): BoardLayout {
  return { sections: layout.sections.map(section => (section.id === id ? { ...section, color } : section)) };
}

export function removeSpace(layout: BoardLayout, id: string): BoardLayout {
  return { sections: layout.sections.filter(section => section.id !== id) };
}

export function shiftSpace(layout: BoardLayout, id: string, delta: -1 | 1): BoardLayout {
  const from = layout.sections.findIndex(section => section.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= layout.sections.length) return layout;
  const sections = [...layout.sections];
  [sections[from], sections[to]] = [sections[to], sections[from]];
  return { sections };
}

export type PersonGroup = { key: string; person: BoardPerson | null; cards: BoardCard[]; latest: string };

/** Groups by whoever touched a page last (its creator if nobody has), most recently active person first. */
export function groupByPerson(cards: readonly BoardCard[]): PersonGroup[] {
  const groups = new Map<string, PersonGroup>();
  for (const card of cards) {
    const person = card.lastEditor ?? card.creator;
    const key = person?.id ?? 'former';
    const group = groups.get(key) ?? { key, person, cards: [], latest: card.updatedAt };
    group.cards.push(card);
    if (card.updatedAt > group.latest) group.latest = card.updatedAt;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.latest.localeCompare(a.latest));
}

export function filterCards(cards: readonly BoardCard[], query: string): BoardCard[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...cards];
  return cards.filter(card => `${card.title} ${card.snippet} ${card.parentTitle ?? ''}`.toLowerCase().includes(needle));
}

export function relativeTime(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: days > 330 ? 'numeric' : undefined });
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** A steady colour per person, so an avatar looks the same everywhere. */
export function colorForPerson(id: string): BoardColor {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return BOARD_COLORS[hash % BOARD_COLORS.length];
}
