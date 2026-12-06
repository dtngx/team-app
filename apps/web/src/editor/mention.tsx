import { pageKey, type MentionRef } from '@team-app/shared';
import { Extension, mergeAttributes, Node } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import { useQuery } from '@tanstack/react-query';
import { MentionChip, MentionOptionIcon } from '../components/Mention';
import { t } from '../i18n';
import { fetchMentionOptions } from '../lib/mentions';
import { pageTitles } from '../lib/pages';
import { renderSuggest, type MenuItem } from './suggest';

/* @Erwähnungen im Editor: Personen und Seiten/Einträge als eigener Knoten. */

export const Mention = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    id: { default: null },
    /** 'person' | 'page' */
    kind: { default: 'person' },
    /** Name beim Einfügen (für Suche und Klartext). */
    label: { default: '' },
  }),
  parseHTML: () => [{ tag: 'span[data-mention]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'span',
    mergeAttributes({ 'data-mention': HTMLAttributes.kind, class: 'mention' }),
    `@${HTMLAttributes.label}`,
  ],
  renderText: ({ node }) => `@${node.attrs.label as string}`,
  addNodeView: () => ReactNodeViewRenderer(MentionView),
});

function MentionView({ node, selected, editor, getPos }: ReactNodeViewProps) {
  const id = node.attrs.id as string;
  const kind = node.attrs.kind as 'person' | 'page';
  const label = (node.attrs.label as string) || t.comments.unknown;
  // Seiten: aktueller Titel, nur wenn lesbar.
  const { data, isLoading } = useQuery({
    queryKey: ['pageTitle', id],
    queryFn: () => pageTitles([id]).then((r) => r[id] ?? null),
    enabled: kind === 'page',
    staleTime: 15_000,
  });
  const ref: MentionRef =
    kind === 'person'
      ? { key: id, kind, id, name: label }
      : data
        ? {
            key: pageKey(id),
            kind,
            id,
            name: data.title || t.wiki.untitled,
            icon: data.icon,
            workspaceId: data.workspaceId,
          }
        : { key: pageKey(id), kind, id, name: label, hidden: !isLoading };
  // Text des Absatzes als Vorschlag für „Aufgabe anlegen“.
  const blockText = () => {
    const pos = getPos();
    if (typeof pos !== 'number') return '';
    const $pos = editor.state.doc.resolve(pos);
    return $pos.parent.textBetween(0, $pos.parent.content.size, ' ', (n) =>
      n.type.name === 'mention' ? `@${n.attrs.label as string}` : '',
    );
  };
  return (
    <NodeViewWrapper as="span" className={`mention-wrap${selected ? ' sel' : ''}`}>
      {kind === 'page' && isLoading ? (
        <span className="mention m-page">{label}</span>
      ) : (
        <MentionChip r={ref} plain text={kind === 'person' ? blockText() : undefined} />
      )}
    </NodeViewWrapper>
  );
}

/** „@“ öffnet die Auswahl. */
export const MentionSuggest = Extension.create<{ pageId: string }>({
  name: 'mentionSuggest',
  addOptions: () => ({ pageId: '' }),
  addProseMirrorPlugins() {
    const pageId = this.options.pageId;
    return [
      Suggestion<MenuItem, MenuItem>({
        editor: this.editor,
        pluginKey: new PluginKey('mentionSuggest'),
        char: '@',
        placement: 'bottom-start',
        debounce: 120,
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          return !$from.parent.type.spec.code;
        },
        items: async ({ query }) => {
          const opts = await fetchMentionOptions(pageId, query).catch(() => []);
          return opts.map((o) => ({
            key: o.key,
            label: o.name,
            hint: o.detail,
            group: o.kind === 'person' ? t.mention.people : t.mention.pages,
            icon: <MentionOptionIcon o={o} />,
            run: (e, r) =>
              e
                .chain()
                .focus()
                .deleteRange(r)
                .insertContent([
                  { type: 'mention', attrs: { id: o.id, kind: o.kind, label: o.name } },
                  { type: 'text', text: ' ' },
                ])
                .run(),
          }));
        },
        command: ({ editor, range, props }) => props.run(editor, range),
        render: renderSuggest(t.mention.none),
      }),
    ];
  },
});
