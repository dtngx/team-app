import { join } from 'node:path';

/** Größte erlaubte Datei (Bilder, PDFs). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Dateitypen, die der Browser direkt anzeigen darf; alles andere wird heruntergeladen. */
export const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

export const filePath = (dataDir: string, id: string) => join(dataDir, 'files', id);
