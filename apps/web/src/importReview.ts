export function selectTurns<T>(turns: readonly T[], selectedIndices: readonly number[] | null): T[] {
  if (selectedIndices === null) return [...turns];
  const selected = new Set(selectedIndices);
  return turns.filter((_, index) => selected.has(index));
}

export function toggleSelectedIndex(indices: readonly number[], index: number, count: number): number[] {
  if (!Number.isInteger(index) || index < 0 || index >= count) return [...indices];
  const selected = new Set(indices);
  if (selected.has(index)) selected.delete(index);
  else selected.add(index);
  return [...selected].filter(value => Number.isInteger(value) && value >= 0 && value < count).sort((a, b) => a - b);
}
