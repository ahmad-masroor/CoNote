import type { DatabaseProperty as Column, DatabaseRow as Row } from '@conote/contracts';

export function valueOf(row: Row, c: Column): unknown {
  return c.type === 'created' ? row.createdAt : c.type === 'edited' ? row.updatedAt : row.properties[c.id];
}
export function display(v: unknown): string {
  if (v && typeof v === 'object' && 'start' in v && 'end' in v) return v.start + ' / ' + v.end;
  return Array.isArray(v) ? v.join(', ') : String(v ?? '');
}
export function calculate(rows: Row[], c: Column, op: string) {
  const values = rows.map((r) => valueOf(r, c)).filter((v) => v != null && v !== '');
  if (op === 'count') return values.length;
  const sum = values.reduce<number>((n, v) => n + Number(v), 0);
  return op === 'sum' ? sum : values.length ? Number((sum / values.length).toFixed(3)) : '—';
}

export function parseCsv(text: string) {
  const rows: string[][] = [];
  let quoted = false,
    cell = '',
    row: string[] = [];
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && [',', '\r', '\n'].includes(ch)) {
      row.push(cell);
      cell = '';
      if (ch !== ',') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (ch === '\r' && text[i + 1] === '\n') i++;
      }
    } else cell += ch;
  }
  if (quoted) throw Error('Unclosed CSV quotation');
  if (row.length || cell) rows.push([...row, cell]);
  return rows;
}
export function convert(c: Column, text: string): unknown {
  if (!text) return null;
  if (c.type === 'number') {
    if (!Number.isFinite(Number(text))) throw Error('Invalid number');
    return Number(text);
  }
  if (c.type === 'checkbox') return /^(true|yes|1)$/i.test(text);
  if (c.type === 'multi-select') return text.split(',').map((v) => v.trim());
  if (c.type === 'date' && text.includes(' / ')) {
    const [start, end] = text.split(' / ');
    return { start, end };
  }
  return text;
}
export function serialize(columns: Column[], rows: Row[], markdown = false) {
  const lines = [columns.map((c) => c.name), ...rows.map((r) => columns.map((c) => display(valueOf(r, c))))];
  if (markdown) {
    lines.splice(
      1,
      0,
      columns.map(() => '---')
    );
    return lines
      .map(
        (line) => '| ' + line.map((v) => v.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')).join(' | ') + ' |'
      )
      .join('\n');
  }
  return lines
    .map((line) =>
      line.map((v) => '"' + v.replace(/^([=+@\t\r]|-(?!\d))/, "'$1").replace(/"/g, '""') + '"').join(',')
    )
    .join('\r\n');
}
export function shiftDate(value: unknown, day: string) {
  const [start, end] = display(value).split(' / ');
  if (!end) return day;
  return {
    start: day,
    end: new Date(Date.parse(day) + Date.parse(end) - Date.parse(start)).toISOString().slice(0, 10)
  };
}
export function daysFor(anchor: string, week: boolean) {
  const date = new Date(anchor + 'T00:00:00Z');
  if (!week) date.setUTCDate(1);
  date.setUTCDate(date.getUTCDate() - date.getUTCDay());
  return Array.from({ length: week ? 7 : 42 }, (_, i) =>
    new Date(+date + i * 86400000).toISOString().slice(0, 10)
  );
}
