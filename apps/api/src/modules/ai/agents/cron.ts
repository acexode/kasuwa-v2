/** Minimal 5-field cron matcher (minute hour day-of-month month day-of-week), evaluated in UTC. Supports `*`, lists, ranges and steps. */
function fieldMatches(spec: string, value: number, min: number, max: number): boolean {
  for (const part of spec.split(',')) {
    const [rangePart = '*', stepPart] = part.split('/');
    const step = stepPart ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step < 1) return false;
    let lo = min;
    let hi = max;
    if (rangePart !== '*') {
      const [a, b] = rangePart.split('-');
      lo = Number(a);
      hi = b === undefined ? (stepPart ? max : lo) : Number(b);
    }
    if (Number.isNaN(lo) || Number.isNaN(hi)) return false;
    if (value >= lo && value <= hi && (value - lo) % step === 0) return true;
  }
  return false;
}

const RANGES: Array<[number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];

/** Every list item must parse and stay inside its field's range, so "99 99 * * *" is rejected instead of silently never firing. */
function fieldValid(spec: string, min: number, max: number): boolean {
  return spec.split(',').every((part) => {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) return false;
    if (m[2] !== undefined && Number(m[2]) < 1) return false;
    if (m[1] === '*') return true;
    const [a, b] = m[1]!.split('-').map(Number) as [number, number | undefined];
    const hi = b ?? a;
    return a >= min && hi <= max && a <= hi;
  });
}

export function isValidCron(expr: string): boolean {
  const f = expr.trim().split(/\s+/);
  return f.length === 5 && f.every((x, i) => fieldValid(x, RANGES[i]![0], RANGES[i]![1]));
}

export function matchesCron(expr: string, d: Date): boolean {
  if (!isValidCron(expr)) return false;
  const [mi, h, dom, mon, dow] = expr.trim().split(/\s+/) as [string, string, string, string, string];
  return (
    fieldMatches(mi, d.getUTCMinutes(), 0, 59) &&
    fieldMatches(h, d.getUTCHours(), 0, 23) &&
    fieldMatches(dom, d.getUTCDate(), 1, 31) &&
    fieldMatches(mon, d.getUTCMonth() + 1, 1, 12) &&
    fieldMatches(dow, d.getUTCDay(), 0, 6)
  );
}
