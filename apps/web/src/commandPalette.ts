export type CommandItem = { id: string; label: string; keywords: string };

export function filterCommandItems<T extends CommandItem>(items: readonly T[], query: string): T[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...items];
  return items.filter(item => {
    const haystack = `${item.label} ${item.keywords}`.toLocaleLowerCase();
    return terms.every(term => haystack.includes(term));
  });
}
