import type { SnippetDto } from '@team-app/shared';
import { Extension, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { ReactRenderer } from '@tiptap/react';
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion';
import { SnippetPicker, type PickerHandle } from '../components/Snippets';
import { errorText } from '../lib/api';
import {
  fetchSnippetContent,
  fetchSnippets,
  matchSnippets,
  openSnippetDialog,
} from '../lib/snippets';
import { toast } from '../lib/toast';

type Pick = { snippet: SnippetDto } | { create: true };

/** Snippet an der Stelle einfügen (Inhalt mit Formatierung). */
async function insertSnippet(editor: Editor, range: Range, id: string) {
  editor.chain().focus().deleteRange(range).run();
  try {
    const { json } = await fetchSnippetContent(id);
    const content = (json.content as unknown[] | undefined) ?? [];
    if (content.length) editor.chain().focus().insertContentAt(range.from, content).run();
  } catch (e) {
    toast(errorText(e));
  }
}

/** „;“ öffnet die Snippets: Liste mit Vorschau, am Ende „Neues Snippet“. */
export const SnippetSuggest = Extension.create<{ workspaceId: string }>({
  name: 'snippetSuggest',
  addOptions: () => ({ workspaceId: '' }),
  addProseMirrorPlugins() {
    const workspaceId = this.options.workspaceId;
    return [
      Suggestion<SnippetDto, Pick>({
        editor: this.editor,
        pluginKey: new PluginKey('snippetSuggest'),
        char: ';',
        placement: 'bottom-start',
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          return !$from.parent.type.spec.code;
        },
        items: async ({ query }) => {
          const list = await fetchSnippets().catch(() => []);
          return matchSnippets(list, query).slice(0, 30);
        },
        command: ({ editor, range, props }) => {
          if ('snippet' in props) void insertSnippet(editor, range, props.snippet.id);
          else {
            const title = editor.state.doc.textBetween(range.from + 1, range.to).trim();
            editor.chain().focus().deleteRange(range).run();
            openSnippetDialog({ workspaceId, title });
          }
        },
        render: () => {
          let renderer: ReactRenderer<PickerHandle> | null = null;
          let unmount: (() => void) | null = null;
          const toProps = (p: SuggestionProps<SnippetDto, Pick>) => ({
            items: p.items,
            query: p.query,
            loading: p.loading,
            onPick: (s: SnippetDto) => p.command({ snippet: s }),
            onCreate: () => p.command({ create: true }),
          });
          return {
            onStart: (p) => {
              renderer = new ReactRenderer(SnippetPicker, { props: toProps(p), editor: p.editor });
              renderer.element.classList.add('suggest-host');
              unmount = p.mount(renderer.element as HTMLElement);
            },
            onUpdate: (p) => renderer?.updateProps(toProps(p)),
            onKeyDown: ({ event }) => {
              if (event.key === 'Escape') return false;
              return renderer?.ref?.onKeyDown(event) ?? false;
            },
            onExit: () => {
              unmount?.();
              renderer?.destroy();
              renderer = null;
              unmount = null;
            },
          };
        },
      }),
    ];
  },
});
