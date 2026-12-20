import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { formatLongDate, getIsoWeek } from '@shared/dates';

const FALLBACK_DAILY_TEMPLATE = `---
id: "{{id}}"
title: "Daily Note · {{date}}"
tags:
  - daily
status: In Progress
priority: Medium
progress: 0
updated: "{{isoNow}}"
---

# Morning Intention

Focus on today's highest-leverage writing and synthesis.

## Synced Tasks

- [ ] Review open research threads

## Notes & Reflections

`;

export async function renderDailyTemplate(vaultRoot: string, isoDate: string): Promise<string> {
  const templatePath = path.join(vaultRoot, '.folio', 'templates', 'daily.md');
  let tpl = FALLBACK_DAILY_TEMPLATE;
  try {
    tpl = await fs.readFile(templatePath, 'utf8');
  } catch {
    // Use fallback template
  }
  return tpl
    .replace(/\{\{id\}\}/g, randomUUID())
    .replace(/\{\{date\}\}/g, isoDate)
    .replace(/\{\{weekday\}\}/g, formatLongDate(isoDate).split(',')[0] ?? '')
    .replace(/\{\{week\}\}/g, String(getIsoWeek(isoDate)))
    .replace(/\{\{isoNow\}\}/g, new Date().toISOString());
}
