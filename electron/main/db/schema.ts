import { z } from 'zod';
import { columnSchema, viewSpecSchema } from '@shared/ipc/schemas';

export const databaseYamlSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  source: z
    .object({
      folders: z.array(z.string()).optional(),
      includeTag: z.string().optional(),
    })
    .default({}),
  columns: z.array(columnSchema).min(1),
  views: z.array(viewSpecSchema).min(1),
});

export type DatabaseYamlSpec = z.infer<typeof databaseYamlSchema>;
