import { z } from 'zod';

/** Konfiguration aus Umgebungsvariablen, beim Start geprüft. */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** Öffentliche Adresse der App, z. B. https://team.example.de */
  PUBLIC_URL: z.url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  /** Mindestens 32 zufällige Zeichen, z. B. `openssl rand -base64 32` */
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Anmeldung mit Microsoft 365 (Entra ID). Ohne Client-ID ist sie ausgeschaltet. */
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_TENANT_ID: z.string().default('organizations'),
  /** E-Mail der ersten Instanz-Admin-Person; erhält beim ersten Start eine Einladung. */
  BOOTSTRAP_ADMIN_EMAIL: z.email().optional(),
  /**
   * Workspaces, die beim ersten Start angelegt werden.
   * Format: Name:art[:admin];Name:art …  art = partei | gemeinsam,
   * ":admin" macht die erste Admin-Person dort zur Workspace-Admin.
   */
  SEED_WORKSPACES: z.string().default(''),
  /** Ordner für hochgeladene Dateien (Bilder, PDFs). */
  DATA_DIR: z.string().default('./data'),
  /** Ordner mit der gebauten Web-Oberfläche; leer = nur API. */
  WEB_DIST: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Ungültige Konfiguration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
