import * as Y from 'yjs';

/** Name des Fragments, das der Editor (Tiptap Collaboration) verwendet. */
export const FRAGMENT = 'default';

export type PmNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

/** Yjs-Inhalt in ProseMirror-JSON umwandeln (für Versionen und Vorschau). */
export function ydocToJson(doc: Y.Doc): PmNode {
  return { type: 'doc', content: childrenToJson(doc.getXmlFragment(FRAGMENT)) };
}

function childrenToJson(parent: Y.XmlFragment | Y.XmlElement): PmNode[] {
  const out: PmNode[] = [];
  for (const child of parent.toArray()) {
    if (child instanceof Y.XmlElement) {
      const attrs = child.getAttributes() as Record<string, unknown>;
      const node: PmNode = { type: child.nodeName };
      if (Object.keys(attrs).length) node.attrs = attrs;
      const content = childrenToJson(child);
      if (content.length) node.content = content;
      out.push(node);
    } else if (child instanceof Y.XmlText) {
      for (const op of child.toDelta() as {
        insert: unknown;
        attributes?: Record<string, Record<string, unknown> | null>;
      }[]) {
        if (typeof op.insert !== 'string' || !op.insert) continue;
        const node: PmNode = { type: 'text', text: op.insert };
        const marks = Object.entries(op.attributes ?? {}).map(([type, attrs]) =>
          attrs && Object.keys(attrs).length ? { type, attrs } : { type },
        );
        if (marks.length) node.marks = marks;
        out.push(node);
      }
    }
  }
  return out;
}

/** ProseMirror-JSON in ein neues Yjs-Dokument schreiben (wie y-prosemirror, z. B. für Snippets). */
export function jsonToYdoc(json: PmNode): Y.Doc {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(FRAGMENT);
  const build = (nodes: PmNode[]): (Y.XmlElement | Y.XmlText)[] => {
    const out: (Y.XmlElement | Y.XmlText)[] = [];
    let text: Y.XmlText | null = null;
    let len = 0;
    for (const n of nodes) {
      if (n.type === 'text') {
        if (!text) {
          text = new Y.XmlText();
          out.push(text);
          len = 0;
        }
        const attrs = Object.fromEntries((n.marks ?? []).map((m) => [m.type, m.attrs ?? {}]));
        text.insert(len, n.text ?? '', attrs);
        len += (n.text ?? '').length;
        continue;
      }
      text = null;
      const el = new Y.XmlElement(n.type);
      for (const [k, v] of Object.entries(n.attrs ?? {})) {
        if (v !== null && v !== undefined) el.setAttribute(k, v as string);
      }
      el.insert(0, build(n.content ?? []));
      out.push(el);
    }
    return out;
  };
  fragment.insert(0, build(json.content ?? []));
  return doc;
}

const BLOCKS = new Set([
  'paragraph',
  'heading',
  'listItem',
  'taskItem',
  'blockquote',
  'codeBlock',
  'tableCell',
  'tableHeader',
  'callout',
  'linkCard',
  'contactCard',
  'projectCard',
  'video',
]);

/** Klartext für die Suche: Blöcke durch Zeilenumbrüche getrennt. */
export function jsonToText(node: PmNode): string {
  const parts: string[] = [];
  const walk = (n: PmNode) => {
    if (n.text) parts.push(n.text);
    if (n.type === 'pageLink' && typeof n.attrs?.title === 'string') parts.push(n.attrs.title);
    if (n.type === 'mention' && typeof n.attrs?.label === 'string') parts.push(`@${n.attrs.label}`);
    // Blöcke ohne Text: Name, Titel bzw. Adresse für die Suche.
    if (
      n.type === 'linkCard' ||
      n.type === 'contactCard' ||
      n.type === 'projectCard' ||
      n.type === 'video'
    ) {
      for (const k of ['label', 'title', 'host', 'name']) {
        const v = n.attrs?.[k];
        if (typeof v === 'string' && v) parts.push(`${v} `);
      }
    }
    for (const c of n.content ?? []) walk(c);
    if (BLOCKS.has(n.type)) parts.push('\n');
  };
  walk(node);
  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Name der Y.Map mit den Elementen eines Canvas (Excalidraw-Elemente als JSON). */
export const CANVAS_ELEMENTS = 'elements';

/** Klartext eines Canvas für die Suche: Texte der nicht gelöschten Elemente. */
export function canvasText(doc: Y.Doc): string {
  const parts: string[] = [];
  for (const el of doc
    .getMap<{ type?: string; text?: string; isDeleted?: boolean }>(CANVAS_ELEMENTS)
    .values()) {
    if (!el.isDeleted && el.type === 'text' && el.text) parts.push(el.text);
  }
  return parts.join('\n').slice(0, 100_000);
}
