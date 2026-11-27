import { createReadStream, createWriteStream, type WriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { CsvParser, csvLine, detectDelimiter } from './csv';

export type SourceRow = { rowNumber: number; cells: unknown[] };
export type FileKind = 'csv' | 'xlsx';

export function fileKind(name: string): FileKind {
  const l = name.toLowerCase();
  if (l.endsWith('.xlsx') || l.endsWith('.xlsm')) return 'xlsx';
  if (l.endsWith('.csv') || l.endsWith('.tsv') || l.endsWith('.txt')) return 'csv';
  throw new Error('Unsupported file type. Upload a .csv or .xlsx file');
}

/** Normalises an exceljs cell value (rich text, hyperlinks, formulas) to a plain scalar or Date. */
export function plainCell(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('');
    if ('result' in o) return plainCell(o.result);
    if ('text' in o) return plainCell(o.text);
    if ('hyperlink' in o) return String(o.hyperlink);
    if ('error' in o) return null;
    return JSON.stringify(v);
  }
  return v;
}

/** Sheet names in workbook order, read from workbook.xml (the streaming reader does not expose names reliably). */
export async function listSheets(path: string, kind: FileKind): Promise<string[]> {
  if (kind === 'csv') return ['Sheet1'];
  const zip = await JSZip.loadAsync(await readFile(path));
  const xml = (await zip.file('xl/workbook.xml')?.async('string')) ?? '';
  const names = [...xml.matchAll(/<sheet\s[^>]*?name="([^"]*)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
  return names.length ? names : ['Sheet1'];
}

/** Streams rows (1-based row numbers, empty trailing rows skipped). XLSX sheets are selected by name or 0-based index. */
export async function* readRows(path: string, kind: FileKind, opts: { sheet?: string | number; delimiter?: string } = {}): AsyncGenerator<SourceRow> {
  if (kind === 'csv') {
    const stream = createReadStream(path);
    const decoder = new StringDecoder('utf8');
    let delimiter = opts.delimiter;
    let parser: CsvParser | null = null;
    let n = 0;
    const buf: string[][] = [];
    for await (const chunk of stream) {
      const text = decoder.write(chunk as Buffer);
      parser ??= new CsvParser((delimiter ??= detectDelimiter(text)));
      parser.push(text, (r) => buf.push(r));
      while (buf.length) yield { rowNumber: ++n, cells: buf.shift()! };
    }
    parser?.push(decoder.end(), (r) => buf.push(r));
    parser?.end((r) => buf.push(r));
    while (buf.length) yield { rowNumber: ++n, cells: buf.shift()! };
    return;
  }
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(path, { worksheets: 'emit', sharedStrings: 'cache', styles: 'ignore', hyperlinks: 'ignore', entries: 'ignore' });
  let wanted = typeof opts.sheet === 'number' ? opts.sheet : 0;
  if (typeof opts.sheet === 'string') {
    const i = (await listSheets(path, 'xlsx')).indexOf(opts.sheet);
    if (i < 0) throw new Error(`Sheet "${opts.sheet}" not found`);
    wanted = i;
  }
  let idx = -1;
  for await (const ws of reader) {
    idx++;
    const match = wanted === idx;
    if (!match) continue;
    for await (const row of ws as unknown as AsyncIterable<ExcelJS.Row>) {
      const values = (row.values as unknown[]).slice(1); // exceljs rows are 1-based
      const cells = values.map(plainCell);
      if (cells.every((c) => c === null || c === '')) continue;
      yield { rowNumber: row.number, cells };
    }
    return;
  }
}

export type GridWriter = { writeRow(cells: unknown[]): Promise<void>; finish(): Promise<void> };

/** Streaming CSV writer (UTF-8 with BOM so Excel opens it correctly). */
export function createCsvWriter(path: string): GridWriter {
  const out: WriteStream = createWriteStream(path);
  out.write('﻿');
  return {
    async writeRow(cells) {
      if (!out.write(csvLine(cells))) await new Promise<void>((r) => out.once('drain', () => r()));
    },
    finish: () => new Promise<void>((res, rej) => { out.once('error', rej); out.end(() => res()); }),
  };
}

export function createXlsxWriter(path: string, sheetName = 'Export'): GridWriter {
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: path, useStyles: false, useSharedStrings: false });
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  return {
    async writeRow(cells) {
      ws.addRow(cells.map((c) => (c !== null && typeof c === 'object' && !(c instanceof Date) ? JSON.stringify(c) : c ?? null))).commit();
    },
    async finish() {
      ws.commit();
      await wb.commit();
    },
  };
}

export function createGridWriter(format: 'CSV' | 'XLSX', path: string, sheetName?: string): GridWriter {
  return format === 'CSV' ? createCsvWriter(path) : createXlsxWriter(path, sheetName);
}
