import type Database from 'better-sqlite3';
import type { SyncedTaskItem } from '@shared/types/index';

export function queryDailyTasks(db: Database.Database, dateIso: string): SyncedTaskItem[] {
  const rows = db
    .prepare(
      `SELECT t.task_id, t.block_id, t.line_number, t.item_ordinal, t.checked, t.text, t.due_date,
              n.rel_path, n.title, n.daily_date, n.is_daily
       FROM tasks t
       JOIN notes n ON n.path_key = t.note_path_key
       WHERE (n.daily_date = ?)
          OR (t.checked = 0 AND t.due_date IS NOT NULL AND t.due_date <= ?)
          OR (t.checked = 0 AND n.is_daily = 1 AND n.daily_date < ? AND n.daily_date >= date(?, '-7 days'))
       ORDER BY
         CASE WHEN n.daily_date = ? THEN 0 ELSE 1 END,
         t.checked ASC,
         t.item_ordinal ASC
       LIMIT 50`,
    )
    .all(dateIso, dateIso, dateIso, dateIso, dateIso) as Array<{
    task_id: string;
    block_id: string;
    line_number: number;
    item_ordinal: number;
    checked: number;
    text: string;
    due_date: string | null;
    rel_path: string;
    title: string;
    daily_date: string | null;
    is_daily: number;
  }>;

  return rows.map((r) => ({
    taskId: r.task_id,
    noteRelPath: r.rel_path,
    noteTitle: r.title,
    blockId: r.block_id,
    lineNumber: r.line_number,
    itemOrdinal: r.item_ordinal,
    checked: r.checked === 1,
    text: r.text,
    dueDate: r.due_date,
    isCarryOver: r.daily_date !== dateIso && r.checked === 0,
  }));
}
