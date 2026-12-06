import { join } from 'node:path';

/** Größte erlaubte Datei (Bilder, PDFs). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Größte erlaubte Videodatei (Video-Block). */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/** Videoformate, die Browser abspielen können. */
export const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg']);

/** Dateitypen, die der Browser direkt anzeigen darf; alles andere wird heruntergeladen. */
export const INLINE_TYPES = new Set([
  ...VIDEO_TYPES,
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

export const filePath = (dataDir: string, id: string) => join(dataDir, 'files', id);
