/** Minimal RFC 4180 CSV reader/writer. Handles quotes, embedded newlines, BOM, CRLF and a configurable delimiter. */

export function detectDelimiter(sample: string): string {
  const first = sample.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t', '|'].map((d) => [d, first.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] > 0 ? counts[0]![0] : ',';
}

/** Incremental parser: feed chunks, collect rows. Lets 100k+ row files be read without holding the whole text. */
export class CsvParser {
  private row: string[] = [];
  private field = '';
  private inQuotes = false;
  private pendingQuote = false;
  private started = false;
  private lastWasCr = false;
  private sawField = false;

  constructor(private readonly delimiter = ',') {}

  push(chunk: string, onRow: (row: string[]) => void): void {
    let text = chunk;
    if (!this.started) {
      this.started = true;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    for (let i = 0; i < text.length; i++) {
      const c = text[i]!;
      if (this.inQuotes) {
        if (this.pendingQuote) {
          this.pendingQuote = false;
          if (c === '"') { this.field += '"'; continue; }
          this.inQuotes = false; // the previous quote closed the field; fall through to normal handling
        } else if (c === '"') { this.pendingQuote = true; continue; }
        else { this.field += c; continue; }
      }
      if (this.lastWasCr) {
        this.lastWasCr = false;
        if (c === '\n') continue;
      }
      if (c === '"' && this.field === '') { this.inQuotes = true; this.sawField = true; }
      else if (c === this.delimiter) { this.endField(); }
      else if (c === '\n' || c === '\r') { this.endRow(onRow); this.lastWasCr = c === '\r'; }
      else { this.field += c; this.sawField = true; }
    }
  }

  end(onRow: (row: string[]) => void): void {
    if (this.pendingQuote) { this.pendingQuote = false; this.inQuotes = false; }
    if (this.field !== '' || this.row.length || this.sawField) this.endRow(onRow);
  }

  private endField(): void {
    this.row.push(this.field);
    this.field = '';
    this.sawField = true;
  }

  private endRow(onRow: (row: string[]) => void): void {
    if (!this.sawField && this.row.length === 0 && this.field === '') return; // blank line
    this.endField();
    onRow(this.row);
    this.row = [];
    this.sawField = false;
  }
}

export function parseCsv(text: string, delimiter?: string): string[][] {
  const out: string[][] = [];
  const p = new CsvParser(delimiter ?? detectDelimiter(text));
  p.push(text, (r) => out.push(r));
  p.end((r) => out.push(r));
  return out;
}

/** Prefixes formula-looking cells so spreadsheet apps do not execute them (CSV injection). */
export function neutraliseFormula(s: string): string {
  return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
}

export function csvCell(v: unknown, delimiter = ','): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  s = neutraliseFormula(s);
  return s.includes('"') || s.includes(delimiter) || /[\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(cells: unknown[], delimiter = ','): string {
  return cells.map((c) => csvCell(c, delimiter)).join(delimiter) + '\r\n';
}
