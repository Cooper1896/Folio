import { describe, expect, it } from 'vitest';
import { applyFiltersAndSorts } from '@main/db/queryEngine';
import type { DatabaseRow, DbColumnSchema } from '@shared/types/db';

const columns: DbColumnSchema[] = [
  { id: 'title', name: 'Title', type: 'title' },
  { id: 'status', name: 'Status', type: 'select', property: 'status' },
  { id: 'priority', name: 'Priority', type: 'select', property: 'priority' },
  { id: 'progress', name: 'Progress', type: 'progress', property: 'progress' },
];

const rows: DatabaseRow[] = [
  { notePathKey: 'a', noteRelPath: 'a.md', title: 'Alpha', excerpt: '', isPinned: false, linkCount: 1, updatedAt: '', cells: { status: 'Backlog', priority: 'Low', progress: 20 }, aiCellMeta: {} },
  { notePathKey: 'b', noteRelPath: 'b.md', title: 'Beta', excerpt: '', isPinned: false, linkCount: 3, updatedAt: '', cells: { status: 'In Progress', priority: 'Urgent', progress: 65 }, aiCellMeta: {} },
  { notePathKey: 'c', noteRelPath: 'c.md', title: 'Gamma', excerpt: '', isPinned: false, linkCount: 2, updatedAt: '', cells: { status: 'In Progress', priority: 'High', progress: 90 }, aiCellMeta: {} },
];

describe('database queryEngine', () => {
  it('filters by status and sorts by priority rank', () => {
    const out = applyFiltersAndSorts(
      rows,
      columns,
      [{ columnId: 'status', op: 'eq', value: 'In Progress' }],
      [{ columnId: 'priority', dir: 'asc' }],
    );
    expect(out.map((r) => r.title)).toEqual(['Beta', 'Gamma']);
  });
});
