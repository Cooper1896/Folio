export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return toIsoDate(dt);
}

export function parseDailyDateFromPath(relPath: string): string | null {
  const m = /(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/i.exec(relPath);
  return m ? m[1] : null;
}

export function getIsoWeek(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

export function formatLongDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

export function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatMonthYear(year: number, monthIndex0: number): string {
  const dt = new Date(year, monthIndex0, 1);
  return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

export interface MonthGridCell {
  isoDate: string;
  day: number;
  inCurrentMonth: boolean;
}

export function buildMonthGrid(year: number, monthIndex0: number): MonthGridCell[] {
  const first = new Date(year, monthIndex0, 1);
  const startDow = first.getDay(); // 0 = Sunday
  const start = new Date(year, monthIndex0, 1 - startDow);
  const cells: MonthGridCell[] = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    cells.push({
      isoDate: toIsoDate(dt),
      day: dt.getDate(),
      inCurrentMonth: dt.getMonth() === monthIndex0,
    });
  }
  return cells;
}

export function materializeDateTemplates(text: string, baseDate = new Date()): string {
  const baseIso = toIsoDate(baseDate);
  return text.replace(/\{\{today([+-]\d+)?\}\}/g, (_, offsetRaw?: string) => {
    const offset = offsetRaw ? Number(offsetRaw) : 0;
    return addDaysIso(baseIso, offset);
  });
}
