import { z } from 'zod';

const relPathSchema = z.string().min(1).max(1024);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const providerIdSchema = z.enum(['openai-compatible', 'gemini', 'anthropic', 'ollama']);
const scopeKindSchema = z.enum(['current', 'linked', 'vault']);

export const textQuoteAnchorSchema = z.object({
  blockId: z.string().min(1).max(128),
  quoteText: z.string().min(1).max(4000),
  prefix: z.string().max(128),
  suffix: z.string().max(128),
});

export const spotlightPayloadSchema = textQuoteAnchorSchema.extend({
  rationale: z.string().max(1000).optional(),
  suggestedReplacement: z.string().max(4000).optional(),
});

export const filterRuleSchema = z.object({
  columnId: z.string().min(1),
  op: z.enum(['eq', 'neq', 'contains', 'in', 'is_empty', 'is_not_empty', 'gt', 'lt']),
  value: z.unknown().optional(),
});

export const sortRuleSchema = z.object({
  columnId: z.string().min(1),
  dir: z.enum(['asc', 'desc']),
});

export const columnSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum([
    'title',
    'text',
    'number',
    'progress',
    'select',
    'multi_select',
    'date',
    'checkbox',
    'relation',
    'tags',
    'ai_autofill',
  ]),
  property: z.string().optional(),
  width: z.number().min(60).max(800).optional(),
  options: z
    .array(
      z.object({
        value: z.string(),
        tone: z.enum(['neutral', 'primary', 'success', 'warning', 'danger']),
      }),
    )
    .optional(),
  aiPrompt: z.string().optional(),
  autoRefreshOnSave: z.boolean().optional(),
});

export const viewSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(['table', 'kanban', 'calendar', 'gallery']),
  groupBy: z.string().optional(),
  dateColumn: z.string().optional(),
  sort: z.array(sortRuleSchema).default([]),
  filter: z.array(filterRuleSchema).default([]),
  visibleColumns: z.array(z.string()).optional(),
  cardFields: z.array(z.string()).optional(),
  excerptLines: z.number().int().min(1).max(8).optional(),
});

export const workspaceTabSnapshotSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['note', 'daily', 'graph', 'database', 'spotlight', 'split']),
  targetPath: z.string().optional(),
  secondaryPath: z.string().optional(),
  dailyDate: dateSchema.optional(),
  isPinned: z.boolean().optional(),
});

export const workspaceSnapshotSchema = z.object({
  openTabs: z.array(workspaceTabSnapshotSchema),
  activeTabId: z.string().nullable(),
  leftSidebarOpen: z.boolean(),
  rightInspectorOpen: z.boolean(),
  activeInspectorTab: z.enum(['ai', 'graph', 'links', 'outline']),
});

export const scopeSpecSchema = z.object({
  scopes: z.array(scopeKindSchema).min(1),
  currentNotePath: z.string().optional(),
  secondaryNotePath: z.string().optional(),
});

export const ipcSchemas = {
  'vault:open': z.object({ rootPath: z.string().min(1) }),
  'vault:pickAndOpen': z.object({ createSample: z.boolean().optional() }),
  'vault:getCurrent': z.undefined().or(z.void()),
  'vault:saveWorkspace': workspaceSnapshotSchema,
  'vault:getTree': z.undefined().or(z.void()),
  'vault:readNote': z.object({ relPath: relPathSchema }),
  'vault:writeNote': z.object({
    relPath: relPathSchema,
    bodyMarkdown: z.string(),
    expectedBaseHash: z.string(),
  }),
  'vault:patchFrontmatter': z.object({
    relPath: relPathSchema,
    patch: z.record(z.string(), z.unknown()),
    deletions: z.array(z.string()).optional(),
  }),
  'vault:toggleTask': z.object({
    relPath: relPathSchema,
    blockId: z.string(),
    itemOrdinal: z.number().int().min(0),
    checked: z.boolean(),
  }),
  'vault:createNote': z.object({
    folder: z.string().max(512),
    title: z.string().min(1).max(255),
    initialBody: z.string().optional(),
    frontmatter: z.record(z.string(), z.unknown()).optional(),
    template: z.enum(['blank', 'meeting', 'daily']).optional(),
  }),
  'vault:createFolder': z.object({ relPath: relPathSchema }),
  'vault:renameEntry': z.object({
    oldRelPath: relPathSchema,
    newRelPath: relPathSchema,
    rewriteLinks: z.boolean(),
  }),
  'vault:trashEntry': z.object({ relPath: relPathSchema }),
  'vault:saveAsset': z.object({
    filename: z.string().min(1).max(255),
    bytes: z.instanceof(Uint8Array),
    forNoteRelPath: relPathSchema,
  }),
  'vault:resolveConflict': z.object({
    relPath: relPathSchema,
    resolution: z.enum(['keep_editor', 'accept_disk', 'save_both']),
    editorBody: z.string().optional(),
  }),

  'index:listNotes': z.object({
    folder: z.string().optional(),
    tag: z.string().optional(),
    limit: z.number().int().positive().max(5000).optional(),
  }),
  'index:listTags': z.undefined().or(z.void()),
  'index:getNoteContext': z.object({ relPath: relPathSchema }),
  'index:resolveWikiLink': z.object({ fromRelPath: z.string(), rawTarget: z.string().min(1) }),
  'index:suggestWikiTargets': z.object({
    query: z.string(),
    fromRelPath: z.string(),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  'index:search': z.object({
    query: z.string(),
    scope: z.enum(['all', 'notes', 'databases']),
    tag: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  'index:getGlobalGraph': z.object({
    query: z.string().optional(),
    tags: z.array(z.string()).optional(),
    includeSemantic: z.boolean(),
    includeOrphans: z.boolean(),
  }),
  'index:getDailyBundle': z.object({ date: dateSchema }),
  'index:rebuild': z.object({ reEmbed: z.boolean() }),

  'db:list': z.undefined().or(z.void()),
  'db:load': z.object({
    relPath: relPathSchema,
    viewId: z.string().optional(),
    runtimeFilter: z.array(filterRuleSchema).optional(),
    runtimeSort: z.array(sortRuleSchema).optional(),
  }),
  'db:create': z.object({
    folder: z.string(),
    name: z.string().min(1).max(160),
    sourceFolders: z.array(z.string()),
    includeTag: z.string().optional(),
  }),
  'db:updateCell': z.object({
    dbId: z.string().min(1),
    noteRelPath: relPathSchema,
    columnId: z.string().min(1),
    value: z.unknown(),
  }),
  'db:createEntry': z.object({
    dbId: z.string().min(1),
    title: z.string().min(1).max(255),
    initialCells: z.record(z.string(), z.unknown()).optional(),
  }),
  'db:saveViewSpec': z.object({ dbId: z.string().min(1), view: viewSpecSchema }),
  'db:saveColumnSchema': z.object({ dbId: z.string().min(1), columns: z.array(columnSchema) }),
  'db:runAutofill': z.object({
    dbId: z.string().min(1),
    columnId: z.string().min(1),
    noteRelPaths: z.array(relPathSchema).optional(),
    onlyStale: z.boolean(),
  }),
  'db:proposeAutoOrganize': z.object({ dbId: z.string().min(1) }),
  'db:applyAutoOrganize': z.object({
    dbId: z.string().min(1),
    accepted: z.array(
      z.object({ noteRelPath: relPathSchema, patch: z.record(z.string(), z.unknown()) }),
    ),
  }),

  'ai:getStatus': z.undefined().or(z.void()),
  'ai:getOrCreateThread': z.object({
    kind: z.enum(['copilot', 'spotlight', 'synthesis', 'ask_vault']),
    noteRelPath: z.string().optional(),
    secondaryRelPath: z.string().optional(),
    initialAnchor: textQuoteAnchorSchema.optional(),
  }),
  'ai:sendMessage': z.object({
    threadId: z.string().min(1),
    prompt: z.string().min(1).max(32000),
    scope: scopeSpecSchema,
    editorSnapshot: z.object({ relPath: relPathSchema, bodyMarkdown: z.string() }).optional(),
    activeAnchor: textQuoteAnchorSchema.optional(),
  }),
  'ai:startInlineEdit': z.object({
    relPath: relPathSchema,
    action: z.enum(['rewrite', 'condense', 'expand', 'extract_tasks', 'custom']),
    customInstruction: z.string().max(2000).optional(),
    selectionMarkdown: z.string().min(1).max(16000),
    surroundingContext: z.string().max(8000),
  }),
  'ai:askVaultInstant': z.object({ query: z.string().min(1).max(1000) }),
  'ai:generateDailyBriefing': z.object({ date: dateSchema, force: z.boolean() }),
  'ai:setBriefingCollapsed': z.object({ date: dateSchema, collapsed: z.boolean() }),
  'ai:cancelStream': z.object({ streamId: z.string().min(1) }),
  'ai:updateAnchorState': z.object({
    anchorId: z.string().min(1),
    state: z.enum(['applied', 'noted', 'dismissed']),
  }),

  'settings:get': z.undefined().or(z.void()),
  'settings:update': z.object({
    activeChatProvider: providerIdSchema.nullable().optional(),
    activeEmbedProvider: z.enum(['openai-compatible', 'gemini', 'ollama']).nullable().optional(),
    privacy: z
      .object({
        restrictToLocalScope: z.boolean(),
        privateFolders: z.array(z.string()),
      })
      .optional(),
    appearance: z
      .object({
        theme: z.literal('crisp-light'),
        fontSizePx: z.union([z.literal(14), z.literal(15), z.literal(16)]),
        readingWidthPx: z.union([z.literal(680), z.literal(720), z.literal(780)]),
      })
      .optional(),
    features: z
      .object({
        graphSemanticLinks: z.boolean(),
        dailyAutoBriefing: z.boolean(),
      })
      .optional(),
    shortcuts: z.record(z.string(), z.string()).optional(),
  }),
  'settings:updateProvider': z.object({
    id: providerIdSchema,
    config: z.object({
      enabled: z.boolean().optional(),
      baseUrl: z.string().optional(),
      chatModel: z.string().optional(),
      embedModel: z.string().nullable().optional(),
    }),
    apiKey: z.string().nullable().optional(),
  }),
  'settings:testProvider': z.object({ id: providerIdSchema }),

  'app:getInfo': z.undefined().or(z.void()),
  'app:revealInFileManager': z.object({ relPath: relPathSchema }),
  'app:openExternal': z.object({ url: z.string().url() }),
} as const;
