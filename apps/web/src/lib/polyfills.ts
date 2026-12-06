/**
 * Ersatz für Browser-Funktionen, die nur über HTTPS (sicherer Kontext) existieren.
 * Damit läuft die App auch über http://<IP>:3000 im Büro-Netz, z. B. beim ersten Test.
 * Wird als erstes Modul geladen (main.tsx).
 */

/** UUID v4 aus crypto.getRandomValues (überall verfügbar). */
export function uuid(): string {
  if (typeof crypto.randomUUID === 'function' && window.isSecureContext) {
    return crypto.randomUUID();
  }
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// Auch für Abhängigkeiten (Editor, Canvas), die crypto.randomUUID direkt aufrufen.
if (typeof crypto.randomUUID !== 'function') {
  Object.defineProperty(crypto, 'randomUUID', {
    value: uuid as Crypto['randomUUID'],
    configurable: true,
    writable: true,
  });
}

/** Text in die Zwischenablage; ohne HTTPS über ein verstecktes Textfeld. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Kopieren nicht möglich.');
}
