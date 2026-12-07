import type {
  ContactCardDto,
  LinkPreviewDto,
  ProjectCardDto,
  ProjectOptionDto,
} from '@team-app/shared';
import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  Briefcase,
  Building2,
  Contact,
  Globe,
  Link as LinkIcon,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  Upload,
  Video as VideoIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CellView, Chip } from '../components/database/Cell';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { subscribe } from '../lib/live';
import { toast } from '../lib/toast';
import { avatarColor, initials } from '../lib/workspace';
import type { EditorCtx } from './extensions';

/*
 * Eingebettete Blöcke: Link mit Vorschau, Kontakt, Projekt, Video.
 * Alle Angaben stehen in den Attributen des Knotens, damit alle Personen dasselbe sehen
 * (Echtzeit über Yjs) und Verlauf/Vorschau ohne Nachladen funktionieren.
 */

/** Gerade per Slash-Menü eingefügt: Eingabefeld des neuen Blocks fokussieren. */
let focusNext = false;
export const focusNewEmbed = () => void (focusNext = true);
function useTakeFocus() {
  const [take] = useState(() => {
    const v = focusNext;
    focusNext = false;
    return v;
  });
  return take;
}

/** Eingabezeile im leeren Block (Adresse, Suche). */
function EmbedInput(props: {
  icon: ReactNode;
  placeholder: string;
  onSubmit?: (value: string) => void;
  onChange?: (value: string) => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  const [value, setValue] = useState('');
  const focus = useTakeFocus();
  return (
    <div className="embed-input" contentEditable={false}>
      <span className="ei-icon">{props.icon}</span>
      <input
        autoFocus={focus}
        value={value}
        placeholder={props.placeholder}
        disabled={props.busy}
        onChange={(e) => {
          setValue(e.target.value);
          props.onChange?.(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && value.trim()) {
            e.preventDefault();
            props.onSubmit?.(value.trim());
          }
        }}
      />
      {props.busy && <span className="ei-busy">{t.wiki.embed.loading}</span>}
      {props.children}
    </div>
  );
}

/** Kleine Werkzeugleiste oben rechts im Block (nur beim Bearbeiten, beim Darüberfahren). */
function EmbedTools({ children }: { children: ReactNode }) {
  return (
    <div className="embed-tools" contentEditable={false}>
      {children}
    </div>
  );
}
const ToolBtn = (p: { title: string; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    title={p.title}
    aria-label={p.title}
    onMouseDown={(e) => e.preventDefault()}
    onClick={(e) => {
      e.stopPropagation();
      e.preventDefault();
      p.onClick();
    }}
  >
    {p.children}
  </button>
);

/* ------------------------------- Link ------------------------------------ */

const fetchPreview = (url: string) =>
  api<LinkPreviewDto>(`/api/link-preview?url=${encodeURIComponent(url)}`);

export const LinkCard = Node.create({
  name: 'linkCard',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes: () => ({
    href: { default: '' },
    /** Eigener Name; leer = Titel der Seite. */
    label: { default: '' },
    title: { default: '' },
    description: { default: '' },
    image: { default: '' },
    host: { default: '' },
  }),
  parseHTML: () => [{ tag: 'div[data-link-card]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes({ 'data-link-card': '' }),
    [
      'a',
      { href: HTMLAttributes.href },
      HTMLAttributes.label || HTMLAttributes.title || HTMLAttributes.href,
    ],
  ],
  renderText: ({ node }) =>
    `${(node.attrs.label as string) || (node.attrs.title as string)} ${node.attrs.href as string}`,
  addNodeView: () => ReactNodeViewRenderer(LinkCardView),
});

function LinkCardView({ node, updateAttributes, editor, selected }: ReactNodeViewProps) {
  const a = node.attrs as Record<
    'href' | 'label' | 'title' | 'description' | 'image' | 'host',
    string
  >;
  const [busy, setBusy] = useState(false);
  const [editName, setEditName] = useState(false);
  const [imgOk, setImgOk] = useState(true);
  const e = t.wiki.embed;

  const load = async (raw: string) => {
    setBusy(true);
    try {
      const p = await fetchPreview(raw);
      updateAttributes({
        href: p.url,
        title: p.title ?? '',
        description: p.description ?? '',
        image: p.image ?? '',
        host: p.host,
      });
      setImgOk(true);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!a.href) {
    return (
      <NodeViewWrapper className={`embed embed-empty${selected ? ' sel' : ''}`} data-drag-handle="">
        <EmbedInput icon={<Globe />} placeholder={e.linkPlaceholder} busy={busy} onSubmit={load} />
      </NodeViewWrapper>
    );
  }

  const name = a.label || a.title || a.host;
  const open = () => window.open(a.href, '_blank', 'noopener,noreferrer');
  return (
    <NodeViewWrapper className={`embed link-card${selected ? ' sel' : ''}`} data-drag-handle="">
      <div
        className="lc-main"
        contentEditable={false}
        role="link"
        tabIndex={0}
        title={a.href}
        onClick={() => !editName && open()}
        onKeyDown={(ev) => ev.key === 'Enter' && !editName && open()}
      >
        <div className="lc-text">
          {editName ? (
            <input
              className="lc-name-input"
              autoFocus
              defaultValue={a.label || a.title}
              placeholder={a.title || a.host}
              onClick={(ev) => ev.stopPropagation()}
              onBlur={(ev) => {
                updateAttributes({ label: ev.target.value.trim() });
                setEditName(false);
              }}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur();
                if (ev.key === 'Escape') setEditName(false);
              }}
            />
          ) : (
            <div className="lc-title">{name}</div>
          )}
          {a.description && <div className="lc-desc">{a.description}</div>}
          <div className="lc-host">
            <LinkIcon size={12} />
            <span>{a.host}</span>
          </div>
        </div>
        {a.image && imgOk && (
          <img
            className="lc-img"
            src={a.image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgOk(false)}
          />
        )}
      </div>
      {editor.isEditable && !editName && (
        <EmbedTools>
          <ToolBtn title={e.rename} onClick={() => setEditName(true)}>
            <Pencil />
          </ToolBtn>
          <ToolBtn title={e.refresh} onClick={() => void load(a.href)}>
            <RefreshCw className={busy ? 'spin' : undefined} />
          </ToolBtn>
        </EmbedTools>
      )}
    </NodeViewWrapper>
  );
}

/* ------------------------------ Kontakt ---------------------------------- */

export const ContactCard = Node.create<{ pageId: string }>({
  name: 'contactCard',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions: () => ({ pageId: '' }),
  addAttributes: () => ({ id: { default: null }, label: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-contact]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes({ 'data-contact': HTMLAttributes.id }),
    HTMLAttributes.label || '',
  ],
  renderText: ({ node }) => node.attrs.label as string,
  addNodeView: () => ReactNodeViewRenderer(ContactCardView),
});

function ContactAvatar({ c }: { c: Pick<ContactCardDto, 'id' | 'name' | 'art' | 'image'> }) {
  if (c.image) return <img className="cc-av cc-img" src={c.image} alt="" />;
  return c.art === 'firma' ? (
    <span className="cc-av firm">
      <Building2 size={17} />
    </span>
  ) : (
    <span className="cc-av" style={{ background: avatarColor(c.id) }}>
      {initials(c.name)}
    </span>
  );
}
// Firma nicht wiederholen, wenn sie schon der Name ist (Firmenkontakte).
const subline = (c: ContactCardDto) =>
  [c.funktion, c.firma !== c.name && c.firma].filter(Boolean).join(' · ');

function ContactCardView({ node, updateAttributes, extension, selected }: ReactNodeViewProps) {
  const id = node.attrs.id as string | null;
  const e = t.wiki.embed;
  const { data, isError } = useQuery({
    queryKey: ['contactCard', id],
    queryFn: () => api<ContactCardDto>(`/api/contacts/${id}`),
    enabled: !!id,
    staleTime: 30_000,
    retry: false,
  });
  // Live: Änderungen am Kontakt (oder seiner Datenbank) laden die Karte neu.
  const qc = useQueryClient();
  const dbId = data?.databaseId;
  useEffect(() => {
    if (!id) return;
    const reload = () => void qc.invalidateQueries({ queryKey: ['contactCard', id] });
    const offs = [subscribe(id, reload), ...(dbId ? [subscribe(dbId, reload)] : [])];
    return () => offs.forEach((off) => off());
  }, [id, dbId, qc]);

  if (!id) {
    return (
      <NodeViewWrapper className={`embed embed-empty${selected ? ' sel' : ''}`} data-drag-handle="">
        <ContactPicker
          pageId={(extension.options as { pageId: string }).pageId}
          onPick={(c) => updateAttributes({ id: c.id, label: c.name })}
        />
      </NodeViewWrapper>
    );
  }
  if (isError || (data === undefined && !node.attrs.label)) {
    return (
      <NodeViewWrapper className="embed contact-card missing" data-drag-handle="">
        <div className="cc-main" contentEditable={false}>
          <span className="cc-av firm">
            <Contact size={17} />
          </span>
          <div className="cc-text">
            <div className="cc-name">
              {isError ? e.contactMissing : (node.attrs.label as string)}
            </div>
          </div>
        </div>
      </NodeViewWrapper>
    );
  }
  const c: ContactCardDto = data ?? {
    id,
    workspaceId: '',
    name: node.attrs.label as string,
    icon: null,
    databaseId: null,
    image: null,
    art: null,
    firma: null,
    funktion: null,
    email: null,
    telefon: null,
    mobil: null,
  };
  const phone = c.telefon || c.mobil;
  return (
    <NodeViewWrapper className={`embed contact-card${selected ? ' sel' : ''}`} data-drag-handle="">
      <div className="cc-main" contentEditable={false}>
        {data ? (
          <Link
            to="/w/$id/seite/$pageId"
            params={{ id: c.workspaceId, pageId: c.id }}
            className="cc-link"
            title={e.openContact}
          >
            <ContactAvatar c={c} />
            <div className="cc-text">
              <div className="cc-name">{c.name}</div>
              {subline(c) && <div className="cc-sub">{subline(c)}</div>}
            </div>
          </Link>
        ) : (
          <div className="cc-link">
            <ContactAvatar c={c} />
            <div className="cc-text">
              <div className="cc-name">{c.name}</div>
            </div>
          </div>
        )}
        {(c.email || phone) && (
          <div className="cc-actions">
            {c.email && (
              <a href={`mailto:${c.email}`} title={c.email}>
                <Mail size={14} />
                <span>{c.email}</span>
              </a>
            )}
            {phone && (
              <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} title={phone}>
                <Phone size={14} />
                <span>{phone}</span>
              </a>
            )}
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}

function ContactPicker(props: { pageId: string; onPick: (c: ContactCardDto) => void }) {
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const { data = [], isFetching } = useQuery({
    queryKey: ['contactOptions', props.pageId, q],
    queryFn: () =>
      api<ContactCardDto[]>(
        `/api/pages/${props.pageId}/contact-options?q=${encodeURIComponent(q)}`,
      ),
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  });
  const focus = useTakeFocus();
  useEffect(() => setIndex(0), [q]);
  return (
    <div className="contact-picker" contentEditable={false}>
      <div className="embed-input">
        <span className="ei-icon">
          <Contact />
        </span>
        <input
          autoFocus={focus}
          value={q}
          placeholder={t.wiki.embed.contactPlaceholder}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, data.length - 1));
            else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === 'Enter' && data[index]) props.onPick(data[index]);
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <div className="cp-list">
        {data.map((c, i) => (
          <button
            key={c.id}
            type="button"
            className={`cp-item${i === index ? ' on' : ''}`}
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => props.onPick(c)}
          >
            <ContactAvatar c={c} />
            <span className="cp-name">{c.name}</span>
            {subline(c) && <small>{subline(c)}</small>}
          </button>
        ))}
        {!data.length && !isFetching && <div className="cp-empty">{t.wiki.embed.contactNone}</div>}
      </div>
    </div>
  );
}

/* ------------------------------ Projekt ---------------------------------- */

export const ProjectCard = Node.create<{ pageId: string }>({
  name: 'projectCard',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions: () => ({ pageId: '' }),
  addAttributes: () => ({ id: { default: null }, label: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-project]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes({ 'data-project': HTMLAttributes.id }),
    HTMLAttributes.label || '',
  ],
  renderText: ({ node }) => node.attrs.label as string,
  addNodeView: () => ReactNodeViewRenderer(ProjectCardView),
});

/** Kleines Projektbild (Auswahlliste) oder Aktentasche ohne Bild. */
function ProjectThumb({ p }: { p: Pick<ProjectOptionDto, 'image'> }) {
  if (p.image) return <img className="cc-av pc-thumb" src={p.image} alt="" />;
  return (
    <span className="cc-av firm">
      <Briefcase size={16} />
    </span>
  );
}

const projectLabel = (p: Pick<ProjectOptionDto, 'name' | 'nummer'>) =>
  p.nummer ? `${p.nummer} ${p.name}` : p.name;

function ProjectCardView({ node, updateAttributes, extension, selected }: ReactNodeViewProps) {
  const id = node.attrs.id as string | null;
  const e = t.wiki.embed;
  const { data, isError } = useQuery({
    queryKey: ['projectCard', id],
    queryFn: () => api<ProjectCardDto>(`/api/projects/${id}`),
    enabled: !!id,
    staleTime: 30_000,
    retry: false,
  });
  // Live: Änderungen am Projekt (oder seiner Datenbank) laden die Karte neu.
  const qc = useQueryClient();
  const dbId = data?.databaseId;
  useEffect(() => {
    if (!id) return;
    const reload = () => void qc.invalidateQueries({ queryKey: ['projectCard', id] });
    const offs = [subscribe(id, reload), ...(dbId ? [subscribe(dbId, reload)] : [])];
    return () => offs.forEach((off) => off());
  }, [id, dbId, qc]);
  const [imgOk, setImgOk] = useState(true);
  useEffect(() => setImgOk(true), [data?.image]);

  if (!id) {
    return (
      <NodeViewWrapper className={`embed embed-empty${selected ? ' sel' : ''}`} data-drag-handle="">
        <ProjectPicker
          pageId={(extension.options as { pageId: string }).pageId}
          onPick={(p) => updateAttributes({ id: p.id, label: projectLabel(p) })}
        />
      </NodeViewWrapper>
    );
  }
  if (isError || !data) {
    return (
      <NodeViewWrapper className="embed project-card missing" data-drag-handle="">
        <div className="pc-main" contentEditable={false}>
          <div className="pc-body">
            <div className="pc-head">
              <span className="cc-av firm">
                <Briefcase size={16} />
              </span>
              <div className="pc-name">
                {isError ? e.projectMissing : (node.attrs.label as string) || e.loading}
              </div>
            </div>
          </div>
        </div>
      </NodeViewWrapper>
    );
  }

  const byKey = (k: string) => data.fields.find((f) => f.key === k);
  const filled = (k: string) => {
    const f = byKey(k);
    const c = f && data.cells[f.id];
    return f && c && c.t !== 'empty' ? { f, c } : null;
  };
  const status = filled('status');
  const begin = filled('beginn');
  const end = filled('ende');
  const meta = ['leitung', 'bauherr', 'ort']
    .map(filled)
    .filter((x): x is NonNullable<typeof x> => !!x);
  const view = (x: NonNullable<ReturnType<typeof filled>>) => (
    <CellView field={x.f} cell={x.c} wsId={data.workspaceId} />
  );
  const statusChips =
    status?.c.t === 'select'
      ? status.c.v
          .map((v) => status.f.options.choices?.find((ch) => ch.id === v))
          .filter((ch): ch is NonNullable<typeof ch> => !!ch)
      : [];

  return (
    <NodeViewWrapper className={`embed project-card${selected ? ' sel' : ''}`} data-drag-handle="">
      <div className={`pc-main${data.image && imgOk ? ' with-img' : ''}`} contentEditable={false}>
        {data.image && imgOk && (
          <Link
            to="/w/$id/seite/$pageId"
            params={{ id: data.workspaceId, pageId: data.id }}
            className="pc-img"
            tabIndex={-1}
          >
            <img src={data.image} alt="" loading="lazy" onError={() => setImgOk(false)} />
          </Link>
        )}
        <div className="pc-body">
          <div className="pc-head">
            {!(data.image && imgOk) && (
              <span className="cc-av firm">
                <Briefcase size={16} />
              </span>
            )}
            <Link
              to="/w/$id/seite/$pageId"
              params={{ id: data.workspaceId, pageId: data.id }}
              className="pc-title"
              title={e.openProject}
            >
              {data.nummer && <span className="pc-num">{data.nummer}</span>}
              <span className="pc-name">{data.name}</span>
            </Link>
            {statusChips.length > 0 && (
              <span className="chips pc-status">
                {statusChips.map((ch) => (
                  <Chip key={ch.id} name={ch.name} color={ch.color} />
                ))}
              </span>
            )}
          </div>
          {(meta.length > 0 || begin || end) && (
            <dl className="pc-meta">
              {meta.map((x) => (
                <div key={x.f.id}>
                  <dt>{x.f.name}</dt>
                  <dd>{view(x)}</dd>
                </div>
              ))}
              {(begin || end) && (
                <div>
                  <dt>{e.period}</dt>
                  <dd>
                    {begin && view(begin)}
                    {begin && end && <span className="pc-dash">–</span>}
                    {end && view(end)}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  );
}

function ProjectPicker(props: { pageId: string; onPick: (p: ProjectOptionDto) => void }) {
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const { data = [], isFetching } = useQuery({
    queryKey: ['projectOptions', props.pageId, q],
    queryFn: () =>
      api<ProjectOptionDto[]>(
        `/api/pages/${props.pageId}/project-options?q=${encodeURIComponent(q)}`,
      ),
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  });
  const focus = useTakeFocus();
  useEffect(() => setIndex(0), [q]);
  return (
    <div className="contact-picker" contentEditable={false}>
      <div className="embed-input">
        <span className="ei-icon">
          <Briefcase />
        </span>
        <input
          autoFocus={focus}
          value={q}
          placeholder={t.wiki.embed.projectPlaceholder}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, data.length - 1));
            else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === 'Enter' && data[index]) props.onPick(data[index]);
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <div className="cp-list">
        {data.map((p, i) => (
          <button
            key={p.id}
            type="button"
            className={`cp-item${i === index ? ' on' : ''}`}
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => props.onPick(p)}
          >
            <ProjectThumb p={p} />
            <span className="cp-name">{p.name}</span>
            {p.nummer && <small>{p.nummer}</small>}
          </button>
        ))}
        {!data.length && !isFetching && <div className="cp-empty">{t.wiki.embed.projectNone}</div>}
      </div>
    </div>
  );
}

/* ------------------------------- Video ----------------------------------- */

export type VideoSource =
  | { kind: 'youtube'; embed: string }
  | { kind: 'vimeo'; embed: string }
  | { kind: 'file'; src: string };

/** Adresse eines Videos erkennen: YouTube, Vimeo oder Videodatei. */
export function parseVideo(raw: string): VideoSource | null {
  if (raw.startsWith('/api/files/')) return { kind: 'file', src: raw };
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.)/, '');
  const startParam = u.searchParams.get('t') ?? u.searchParams.get('start');
  const start = startParam ? parseInt(startParam, 10) : 0;
  const yt = (id: string | null | undefined) =>
    id && /^[\w-]{6,20}$/.test(id)
      ? {
          kind: 'youtube' as const,
          embed: `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`,
        }
      : null;
  if (host === 'youtu.be') return yt(u.pathname.slice(1).split('/')[0]);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') return yt(u.searchParams.get('v'));
    const m = /^\/(embed|shorts|live|v)\/([\w-]+)/.exec(u.pathname);
    return yt(m?.[2]);
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = /\/(?:video\/)?(\d+)(?:\/([\da-f]+))?/.exec(u.pathname);
    if (!m) return null;
    const h = m[2] ?? u.searchParams.get('h');
    return {
      kind: 'vimeo',
      embed: `https://player.vimeo.com/video/${m[1]}${h ? `?h=${h}` : ''}`,
    };
  }
  if (/\.(mp4|webm|mov|m4v|ogv)$/i.test(u.pathname) && u.protocol === 'https:') {
    return { kind: 'file', src: u.toString() };
  }
  return null;
}

export const Video = Node.create<{ ctx: EditorCtx | null }>({
  name: 'video',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions: () => ({ ctx: null }),
  addAttributes: () => ({ src: { default: '' }, name: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-video]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes({ 'data-video': '' }),
    ['a', { href: HTMLAttributes.src }, HTMLAttributes.name || HTMLAttributes.src],
  ],
  renderText: ({ node }) => (node.attrs.name as string) || (node.attrs.src as string),
  addNodeView: () => ReactNodeViewRenderer(VideoView),
});

export const isVideoFile = (f: File) => /^video\/(mp4|webm|quicktime|ogg)$/.test(f.type);

function VideoView({ node, updateAttributes, extension, selected }: ReactNodeViewProps) {
  const src = node.attrs.src as string;
  const name = node.attrs.name as string;
  const ctx = (extension.options as { ctx: EditorCtx | null }).ctx;
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const e = t.wiki.embed;

  const upload = async (f: File) => {
    if (!ctx) return;
    if (!isVideoFile(f)) return toast(e.videoType);
    setBusy(true);
    try {
      const res = await ctx.upload(f);
      updateAttributes({ src: res.url, name: res.name });
    } catch (err) {
      toast(`${t.wiki.uploadFailed}: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const source = src ? parseVideo(src) : null;
  if (!source) {
    return (
      <NodeViewWrapper className={`embed embed-empty${selected ? ' sel' : ''}`} data-drag-handle="">
        <EmbedInput
          icon={<VideoIcon />}
          placeholder={e.videoPlaceholder}
          busy={busy}
          onSubmit={(v) => {
            if (parseVideo(v)) updateAttributes({ src: v, name: '' });
            else toast(e.videoUnknown);
          }}
        >
          {ctx && !busy && (
            <>
              <span className="ei-or">{e.or}</span>
              <button
                type="button"
                className="btn ghost sm"
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={() => fileInput.current?.click()}
              >
                <Upload size={14} />
                {e.videoUpload}
              </button>
              <input
                ref={fileInput}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/ogg"
                hidden
                onChange={(ev) => {
                  const f = ev.target.files?.[0];
                  if (f) void upload(f);
                }}
              />
            </>
          )}
        </EmbedInput>
        {src && <div className="embed-error">{e.videoUnknown}</div>}
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper className={`embed video-block${selected ? ' sel' : ''}`} data-drag-handle="">
      <div className="vb-frame" contentEditable={false}>
        {source.kind === 'file' ? (
          <video src={source.src} controls preload="metadata" playsInline />
        ) : (
          <iframe
            src={source.embed}
            title={name || e.video}
            loading="lazy"
            allow="fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        )}
      </div>
      {source.kind === 'file' && name && (
        <div className="vb-caption" contentEditable={false}>
          <VideoIcon size={13} />
          {name}
        </div>
      )}
    </NodeViewWrapper>
  );
}
