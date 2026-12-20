import { Fragment } from 'react';
import { t } from '../i18n';
import { MOD, SHIFT } from '../lib/keys';
import { Dialog } from './Dialog';

type Row = [label: string, keys: string[]];

/** Übersicht der Tastenkürzel (Nielsen: Hilfe und Effizienz für Geübte). Öffnet mit „?“. */
export function KeysDialog({ onClose }: { onClose: () => void }) {
  const k = t.keys;
  const groups: [string, Row[]][] = [
    [
      k.general,
      [
        [k.search, [MOD, 'K']],
        [k.help, ['?']],
        [t.taskComposer.shortcut, ['A']],
        [k.close, ['Esc']],
      ],
    ],
    [
      k.editor,
      [
        [k.blocks, ['/']],
        [k.mention, ['@']],
        [k.snippet, [';']],
        [k.bold, [MOD, 'B']],
        [k.italic, [MOD, 'I']],
        [k.undo, [MOD, 'Z']],
        [k.redo, [MOD, SHIFT, 'Z']],
        [k.send, [MOD, '↵']],
      ],
    ],
    [
      k.lists,
      [
        [k.move, ['↑', '↓']],
        [k.pick, ['↵']],
      ],
    ],
    [
      k.lightbox,
      [
        [k.browse, ['←', '→']],
        [k.zoom, ['+', '−']],
        [k.fit, ['0']],
      ],
    ],
  ];
  return (
    <Dialog
      title={k.title}
      className="keys-dialog"
      onClose={onClose}
      foot={
        <button className="btn" onClick={onClose}>
          {k.done}
        </button>
      }
    >
      {groups.map(([title, rows]) => (
        <section key={title} className="keys-group">
          <h3>{title}</h3>
          <dl>
            {rows.map(([label, keys]) => (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd>
                  {keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </dd>
              </Fragment>
            ))}
          </dl>
        </section>
      ))}
    </Dialog>
  );
}
