import type { LinkPreviewDto } from '@team-app/shared';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { HttpError } from './access.js';

/*
 * Vorschau für Link-Blöcke: Titel, Beschreibung und Bild einer Webseite.
 * Der Server steht im Büronetz, daher nur öffentliche Adressen (Schutz vor SSRF):
 * jede aufgelöste IP wird geprüft, auch nach Weiterleitungen und beim Verbindungsaufbau.
 */

const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 4;
const CACHE_MS = 6 * 60 * 60 * 1000;

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

export function isPublicAddress(ip: string) {
  const v = isIP(ip);
  if (!v) return false;
  // IPv4 in IPv6 (::ffff:10.0.0.1) wie IPv4 prüfen. (Keine ::ffff-Regel in der Liste:
  // BlockList prüft IPv4 auch gegen IPv6-Netze und würde sonst alles sperren.)
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return !blocked.check(mapped, 'ipv4');
  if (/^(::ffff:|64:ff9b::)/i.test(ip)) return false;
  return !blocked.check(ip, v === 6 ? 'ipv6' : 'ipv4');
}

/** DNS-Auflösung, die nur öffentliche Adressen zurückgibt (für http.request). */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 4);
    const list = (addresses as unknown as LookupAddress[]).filter((a) =>
      isPublicAddress(a.address),
    );
    if (!list.length) {
      const e = Object.assign(new Error('Adresse nicht erlaubt'), { code: 'EBLOCKED' });
      return callback(e, '', 4);
    }
    if ((options as { all?: boolean }).all) {
      return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    }
    callback(null, list[0]!.address, list[0]!.family);
  });
};

function parseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new HttpError(400, 'invalid_input', 'Ungültige Adresse.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'invalid_input', 'Nur http- und https-Adressen.');
  }
  if (url.username || url.password) throw new HttpError(400, 'invalid_input', 'Ungültige Adresse.');
  if (url.port && !['80', '443', '8080', '8443'].includes(url.port)) {
    throw new HttpError(400, 'invalid_input', 'Dieser Port ist nicht erlaubt.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) {
    throw new HttpError(400, 'invalid_input', 'Interne Adressen sind nicht erlaubt.');
  }
  if (/^(localhost|.*\.local|.*\.internal|.*\.lan|.*\.home)$/i.test(host)) {
    throw new HttpError(400, 'invalid_input', 'Interne Adressen sind nicht erlaubt.');
  }
  url.hash = '';
  return url;
}

type Fetched = { url: URL; status: number; type: string; body: string };

function get(url: URL): Promise<{ status: number; location?: string; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: 'GET',
        lookup: safeLookup,
        timeout: TIMEOUT_MS,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TeamApp-Linkvorschau/1.0)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'Accept-Language': 'de-DE,de;q=0.9,en;q=0.6',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const type = String(res.headers['content-type'] ?? '');
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, location: res.headers.location, type, body: '' });
        }
        if (!/html|xml/i.test(type)) {
          res.destroy();
          return resolve({ status, type, body: '' });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          chunks.push(c);
          // Kopfbereich reicht für Titel und Metadaten.
          if (size >= MAX_BYTES) res.destroy();
        });
        const done = () => {
          const buf = Buffer.concat(chunks);
          const charset = /charset=([\w-]+)/i.exec(type)?.[1]?.toLowerCase();
          let body: string;
          try {
            body = new TextDecoder(charset || 'utf-8').decode(buf);
          } catch {
            body = buf.toString('utf8');
          }
          resolve({ status, type, body });
        };
        res.on('end', done);
        res.on('close', done);
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
    req.on('error', reject);
    req.end();
  });
}

async function fetchPage(start: URL): Promise<Fetched> {
  let url = start;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const res = await get(url);
    if (res.location) {
      url = parseUrl(new URL(res.location, url).toString());
      continue;
    }
    return { url, status: res.status, type: res.type, body: res.body };
  }
  throw new HttpError(502, 'bad_gateway', 'Zu viele Weiterleitungen.');
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  hellip: '…',
};

export function decodeEntities(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

const clean = (s: string | undefined | null, max: number) => {
  if (!s) return null;
  const v = decodeEntities(s).replace(/\s+/g, ' ').trim();
  return v ? v.slice(0, max) : null;
};

/** Metadaten aus dem HTML-Kopf (Open Graph, Twitter, <title>). */
export function parseMeta(html: string, base: URL): Omit<LinkPreviewDto, 'url' | 'host'> {
  const head = html.slice(0, MAX_BYTES);
  const meta = new Map<string, string>();
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const attr = (n: string) =>
      new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
    const key = attr('property') ?? attr('name');
    const content = attr('content');
    if (!key || !content) continue;
    const k = (key[1] ?? key[2] ?? key[3] ?? '').toLowerCase();
    const v = content[1] ?? content[2] ?? content[3] ?? '';
    if (k && !meta.has(k)) meta.set(k, v);
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const imageRaw = meta.get('og:image') ?? meta.get('og:image:url') ?? meta.get('twitter:image');
  let image: string | null = null;
  if (imageRaw) {
    try {
      const u = new URL(decodeEntities(imageRaw.trim()), base);
      if (u.protocol === 'https:' || u.protocol === 'http:') image = u.toString();
    } catch {
      /* ungültiges Bild ignorieren */
    }
  }
  return {
    title: clean(meta.get('og:title') ?? meta.get('twitter:title') ?? titleTag, 300),
    description: clean(
      meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description'),
      500,
    ),
    image,
    siteName: clean(meta.get('og:site_name'), 120),
  };
}

const cache = new Map<string, { at: number; value: LinkPreviewDto }>();

export async function fetchLinkPreview(raw: string): Promise<LinkPreviewDto> {
  const url = parseUrl(raw);
  const key = url.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const host = url.hostname.replace(/^www\./, '');
  let value: LinkPreviewDto;
  try {
    const page = await fetchPage(url);
    const meta = page.body ? parseMeta(page.body, page.url) : null;
    value = {
      url: key,
      host,
      title: meta?.title ?? null,
      description: meta?.description ?? null,
      image: meta?.image ?? null,
      siteName: meta?.siteName ?? null,
    };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // Nicht erreichbar: Link bleibt nutzbar, nur ohne Vorschau.
    value = { url: key, host, title: null, description: null, image: null, siteName: null };
  }
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
  return value;
}
