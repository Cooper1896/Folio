import YAML from 'yaml';
import type {
  DatabaseListItem,
  DatabasePayload,
  DatabaseRow,
  DbColumnSchema,
  DbFilterRule,
  DbSortRule,
  DbViewSpec,
} from '@shared/types/db';
import type { IndexClient } from '../index/IndexClient';
import { toPathKey } from '../vault/paths';
import type { DatabaseYamlSpec } from './schema';
import { applyFiltersAndSorts } from './queryEngine';

export class DatabaseService {
  constructor(private readonly index: IndexClient) {}

  async indexDatabaseFile(relPath: string, buffer: Buffer, mtimeMs: number): Promise<void> {
    await this.index.indexDatabaseFile(relPath, buffer, mtimeMs);
  }

  async removeDatabaseByPath(pathKey: string): Promise<void> {
    await this.index.removeDatabaseByPath(pathKey);
  }

  listDatabases(): DatabaseListItem[] {
    const db = this.index.getReadDb();
    const rows = db
      .prepare('SELECT db_id, rel_path, name FROM databases ORDER BY name ASC')
      .all() as Array<{ db_id: string; rel_path: string; name: string }>;
    return rows.map((r) => {
      const payload = this.loadDatabase(r.rel_path);
      return {
        dbId: r.db_id,
        relPath: r.rel_path,
        name: r.name,
        rowCount: payload?.rows.length ?? 0,
      };
    });
  }

  getSpecById(dbId: string): { relPath: string; spec: DatabaseYamlSpec } | null {
    const db = this.index.getReadDb();
    const row = db
      .prepare('SELECT db_id, rel_path, name, source_folder, source_tag, schema_json, views_json FROM databases WHERE db_id = ?')
      .get(dbId) as
      | {
          db_id: string;
          rel_path: string;
          name: string;
          source_folder: string | null;
          source_tag: string | null;
          schema_json: string;
          views_json: string;
        }
      | undefined;
    if (!row) return null;
    let folders: string[] = [];
    if (row.source_folder) {
      try {
        const parsed = JSON.parse(row.source_folder);
        folders = Array.isArray(parsed) ? parsed : [row.source_folder];
      } catch {
        folders = [row.source_folder];
      }
    }
    return {
      relPath: row.rel_path,
      spec: {
        id: row.db_id,
        name: row.name,
        source: { folders, includeTag: row.source_tag ?? undefined },
        columns: JSON.parse(row.schema_json) as DbColumnSchema[],
        views: JSON.parse(row.views_json) as DbViewSpec[],
      },
    };
  }

  loadDatabase(
    relPath: string,
    viewId?: string,
    runtimeFilter?: DbFilterRule[],
    runtimeSort?: DbSortRule[],
  ): DatabasePayload | null {
    const db = this.index.getReadDb();
    const pathKey = toPathKey(relPath);
    const meta = db
      .prepare('SELECT db_id, rel_path, name, source_folder, source_tag, schema_json, views_json FROM databases WHERE path_key = ?')
      .get(pathKey) as
      | {
          db_id: string;
          rel_path: string;
          name: string;
          source_folder: string | null;
          source_tag: string | null;
          schema_json: string;
          views_json: string;
        }
      | undefined;
    if (!meta) return null;

    const columns = JSON.parse(meta.schema_json) as DbColumnSchema[];
    const views = JSON.parse(meta.views_json) as DbViewSpec[];
    let folders: string[] = [];
    if (meta.source_folder) {
      try {
        const parsed = JSON.parse(meta.source_folder);
        folders = Array.isArray(parsed) ? parsed : [meta.source_folder];
      } catch {
        folders = [meta.source_folder];
      }
    }
    const requiredTag = meta.source_tag?.replace(/^#/, '').toLowerCase() ?? null;

    const noteRows = db
      .prepare(
        `SELECT n.path_key, n.rel_path, n.folder, n.title, n.excerpt, n.frontmatter_json, n.body_hash,
                n.is_pinned, n.updated_at,
                (SELECT count(*) FROM wiki_links wl WHERE wl.resolved_path_key = n.path_key OR wl.source_path_key = n.path_key) AS lc
         FROM notes n`,
      )
      .all() as Array<{
      path_key: string;
      rel_path: string;
      folder: string;
      title: string;
      excerpt: string;
      frontmatter_json: string;
      body_hash: string;
      is_pinned: number;
      updated_at: string;
      lc: number;
    }>;

    const cacheRows = db
      .prepare('SELECT note_path_key, column_id, source_hash, value_text, updated_at FROM db_ai_cache WHERE db_id = ?')
      .all(meta.db_id) as Array<{
      note_path_key: string;
      column_id: string;
      source_hash: string;
      value_text: string;
      updated_at: number;
    }>;
    const cacheMap = new Map<string, { source_hash: string; value_text: string; updated_at: number }>();
    for (const c of cacheRows) {
      cacheMap.set(`${c.note_path_key}\0${c.column_id}`, c);
    }

    const folderNorms = folders.map((f) => f.replace(/\\/g, '/').toLowerCase().replace(/^\/+|\/+$/g, ''));
    let taggedSet: Set<string> | null = null;
    if (requiredTag) {
      const tagRows = db
        .prepare('SELECT DISTINCT note_path_key FROM note_tags WHERE tag = ?')
        .all(requiredTag) as Array<{ note_path_key: string }>;
      taggedSet = new Set(tagRows.map((r) => r.note_path_key));
    }

    const rows: DatabaseRow[] = [];

    for (const nr of noteRows) {
      const folderLower = nr.folder.toLowerCase();
      if (folderNorms.length > 0 && !folderNorms.some((fn) => folderLower === fn || folderLower.startsWith(`${fn}/`))) {
        continue;
      }

      if (taggedSet && !taggedSet.has(nr.path_key)) {
        continue;
      }

      let fm: Record<string, unknown> = {};
      try {
        fm = JSON.parse(nr.frontmatter_json) as Record<string, unknown>;
      } catch {
        fm = {};
      }

      const cells: Record<string, unknown> = {};
      const aiCellMeta: DatabaseRow['aiCellMeta'] = {};

      for (const col of columns) {
        if (col.type === 'title') {
          cells[col.id] = nr.title;
        } else if (col.type === 'ai_autofill') {
          const propKey = col.property ?? col.id;
          const cached = cacheMap.get(`${nr.path_key}\0${col.id}`);
          const fmVal = typeof fm[propKey] === 'string' ? (fm[propKey] as string) : '';
          cells[col.id] = fmVal || cached?.value_text || '';
          if (cached) {
            aiCellMeta[col.id] = {
              status: cached.source_hash === nr.body_hash ? 'fresh' : 'stale',
              updatedAt: cached.updated_at,
            };
          } else if (fmVal) {
            aiCellMeta[col.id] = { status: 'fresh' };
          } else {
            aiCellMeta[col.id] = { status: 'empty' };
          }
        } else if (col.property) {
          cells[col.id] = fm[col.property];
        }
      }

      rows.push({
        notePathKey: nr.path_key,
        noteRelPath: nr.rel_path,
        title: nr.title,
        excerpt: nr.excerpt,
        isPinned: nr.is_pinned === 1,
        linkCount: nr.lc,
        updatedAt: nr.updated_at,
        cells,
        aiCellMeta,
      });
    }

    const activeView = views.find((v) => v.id === viewId) ?? views[0];
    const filters = runtimeFilter ?? activeView?.filter ?? [];
    const sorts = runtimeSort ?? activeView?.sort ?? [];
    const finalRows = applyFiltersAndSorts(rows, columns, filters, sorts);

    return {
      dbId: meta.db_id,
      relPath: meta.rel_path,
      name: meta.name,
      columns,
      views,
      rows: finalRows,
    };
  }

  async saveAiCache(
    dbId: string,
    notePathKey: string,
    columnId: string,
    sourceHash: string,
    valueText: string,
    modelKey: string,
  ): Promise<void> {
    await this.index.saveAiCache(dbId, notePathKey, columnId, sourceHash, valueText, modelKey);
  }

  serializeDatabaseYaml(spec: DatabaseYamlSpec): string {
    return YAML.stringify(spec, { lineWidth: 0 });
  }
}
