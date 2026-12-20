const STOP_WORDS = new Set('a an and are as at be been but by can for from had has have if in into is it its of on or our that the their them then there these they this to was we were what when where which who will with you your'.split(' '));

function words(value: string): string[] {
  return value.toLocaleLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? [];
}

export function extractTakeaways(source: string, limit = 3): string[] {
  const sentences = source
    .replace(/<[^>]*>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .split(/(?<=[.!?])\s+|\n+/)
    .map(sentence => sentence.replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/, '').trim())
    .filter(sentence => words(sentence).length >= 5);
  if (!sentences.length) return [];

  const frequency = new Map<string, number>();
  for (const sentence of sentences) {
    for (const word of new Set(words(sentence).filter(item => item.length > 2 && !STOP_WORDS.has(item)))) {
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
    }
  }
  const ranked = sentences.map((sentence, index) => {
    const terms = words(sentence).filter(word => word.length > 2 && !STOP_WORDS.has(word));
    const score = terms.reduce((total, word) => total + 1 / (frequency.get(word) ?? 1), 0) / Math.sqrt(Math.max(terms.length, 1));
    return { sentence, index, score };
  });
  return ranked.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, Math.max(1, limit)).sort((a, b) => a.index - b.index).map(item => item.sentence);
}

export function formatTakeaways(items: string[]): string {
  return ['Key takeaways', ...items.map(item => `• ${item}`)].join('\n');
}
