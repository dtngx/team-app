import type { Editor, Range } from '@tiptap/core';
import { ReactRenderer } from '@tiptap/react';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type MenuItem = {
  key: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  group?: string;
  run: (editor: Editor, range: Range) => void;
};

export type MenuHandle = { onKeyDown: (e: KeyboardEvent) => boolean };
type MenuProps = {
  items: MenuItem[];
  command: (item: MenuItem) => void;
  empty: string;
  loading?: boolean;
};

/** Liste für Slash-Menü und Seitensuche: Pfeiltasten, Enter, Maus. */
export const SuggestMenu = forwardRef<MenuHandle, MenuProps>(function SuggestMenu(props, ref) {
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setIndex(0), [props.items]);
  useEffect(() => {
    list.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      const n = props.items.length;
      if (!n) return false;
      if (e.key === 'ArrowDown') return (setIndex((i) => (i + 1) % n), true);
      if (e.key === 'ArrowUp') return (setIndex((i) => (i - 1 + n) % n), true);
      if (e.key === 'Enter' || e.key === 'Tab') {
        const item = props.items[index];
        if (item) props.command(item);
        return true;
      }
      return false;
    },
  }));

  let lastGroup: string | undefined;
  return (
    <div className="suggest" ref={list} role="listbox">
      {props.items.length === 0 && (
        <div className="suggest-empty">{props.loading ? '…' : props.empty}</div>
      )}
      {props.items.map((item, i) => {
        const header = item.group && item.group !== lastGroup ? item.group : null;
        lastGroup = item.group;
        return (
          <div key={item.key}>
            {header && <div className="suggest-group">{header}</div>}
            <button
              type="button"
              role="option"
              aria-selected={i === index}
              data-on={i === index}
              className={`suggest-item${i === index ? ' on' : ''}`}
              onMouseEnter={() => setIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => props.command(item)}
            >
              <span className="suggest-icon">{item.icon}</span>
              <span className="suggest-label">{item.label}</span>
              {item.hint && <span className="suggest-hint">{item.hint}</span>}
            </button>
          </div>
        );
      })}
    </div>
  );
});

/** Verbindet eine Tiptap-Suggestion mit dem React-Menü. */
export function renderSuggest(empty: string) {
  return () => {
    let renderer: ReactRenderer<MenuHandle, MenuProps> | null = null;
    let unmount: (() => void) | null = null;
    const toProps = (p: SuggestionProps<MenuItem, MenuItem>): MenuProps => ({
      items: p.items,
      command: p.command,
      empty,
      loading: p.loading,
    });
    return {
      onStart: (p: SuggestionProps<MenuItem, MenuItem>) => {
        renderer = new ReactRenderer<MenuHandle, MenuProps>(SuggestMenu, {
          props: toProps(p),
          editor: p.editor,
        });
        renderer.element.classList.add('suggest-host');
        unmount = p.mount(renderer.element as HTMLElement);
      },
      onUpdate: (p: SuggestionProps<MenuItem, MenuItem>) => renderer?.updateProps(toProps(p)),
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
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
  };
}
