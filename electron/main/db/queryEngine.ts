import type { DatabaseRow, DbColumnSchema, DbFilterRule, DbSortRule } from '@shared/types/db';

const PRIORITY_RANK: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const STATUS_RANK: Record<string, number> = {
  backlog: 0,
  reading: 1,
  'in progress': 1,
  review: 2,
  reviewed: 3,
  done: 3,
};

function matchesRule(row: DatabaseRow, rule: DbFilterRule): boolean {
  const val = rule.columnId === 'title' ? row.title : row.cells[rule.columnId];
  switch (rule.op) {
    case 'is_empty':
      return val === undefined || val === null || val === '' || (Array.isArray(val) && val.length === 0);
    case 'is_not_empty':
      return !(val === undefined || val === null || val === '' || (Array.isArray(val) && val.length === 0));
    case 'eq':
      return String(val ?? '').toLowerCase() === String(rule.value ?? '').toLowerCase();
    case 'neq':
      return String(val ?? '').toLowerCase() !== String(rule.value ?? '').toLowerCase();
    case 'contains':
      if (Array.isArray(val)) {
        return val.some((item) => String(item).toLowerCase().includes(String(rule.value ?? '').toLowerCase()));
      }
      return String(val ?? '').toLowerCase().includes(String(rule.value ?? '').toLowerCase());
    case 'in':
      if (!Array.isArray(rule.value)) return true;
      return rule.value.map((x) => String(x).toLowerCase()).includes(String(val ?? '').toLowerCase());
    case 'gt':
      return Number(val ?? 0) > Number(rule.value ?? 0);
    case 'lt':
      return Number(val ?? 0) < Number(rule.value ?? 0);
    default:
      return true;
  }
}

function compareValues(a: unknown, b: unknown, col: DbColumnSchema | undefined): number {
  if (col?.id === 'priority' || col?.property === 'priority') {
    const ra = PRIORITY_RANK[String(a ?? '').toLowerCase()] ?? 99;
    const rb = PRIORITY_RANK[String(b ?? '').toLowerCase()] ?? 99;
    if (ra !== rb) return ra - rb;
  }
  if (col?.id === 'status' || col?.property === 'status') {
    const ra = STATUS_RANK[String(a ?? '').toLowerCase()] ?? 99;
    const rb = STATUS_RANK[String(b ?? '').toLowerCase()] ?? 99;
    if (ra !== rb) return ra - rb;
  }
  if (col?.type === 'number' || col?.type === 'progress') {
    return Number(a ?? 0) - Number(b ?? 0);
  }
  if (col?.type === 'checkbox') {
    return (a ? 1 : 0) - (b ? 1 : 0);
  }
  return String(a ?? '').localeCompare(String(b ?? ''));
}

export function applyFiltersAndSorts(
  rows: DatabaseRow[],
  columns: DbColumnSchema[],
  filters: DbFilterRule[],
  sorts: DbSortRule[],
): DatabaseRow[] {
  const colMap = new Map(columns.map((c) => [c.id, c]));
  const out = filters.length > 0 ? rows.filter((r) => filters.every((f) => matchesRule(r, f))) : [...rows];

  if (sorts.length > 0) {
    out.sort((a, b) => {
      for (const s of sorts) {
        const col = colMap.get(s.columnId);
        const va = s.columnId === 'title' ? a.title : a.cells[s.columnId];
        const vb = s.columnId === 'title' ? b.title : b.cells[s.columnId];
        const cmp = compareValues(va, vb, col);
        if (cmp !== 0) return s.dir === 'desc' ? -cmp : cmp;
      }
      return a.title.localeCompare(b.title);
    });
  }
  return out;
}
