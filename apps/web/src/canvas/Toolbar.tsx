import {
  ArrowUpRight,
  AtSign,
  Circle,
  Diamond,
  Eraser,
  FileText,
  Hand,
  Highlighter,
  ImagePlus,
  Minus,
  MousePointer2,
  Pencil,
  RectangleHorizontal,
  Square,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { t } from '../i18n';

export type ToolId =
  | 'selection'
  | 'hand'
  | 'rectangle'
  | 'rounded'
  | 'diamond'
  | 'ellipse'
  | 'arrow'
  | 'line'
  | 'freedraw'
  | 'marker'
  | 'text'
  | 'eraser';

type Tool = { id: ToolId; icon: LucideIcon; key?: string };

/** Werkzeuge in Gruppen (Trennstrich dazwischen). */
const GROUPS: Tool[][] = [
  [
    { id: 'selection', icon: MousePointer2, key: 'V' },
    { id: 'hand', icon: Hand, key: 'H' },
  ],
  [
    { id: 'rectangle', icon: Square, key: 'R' },
    { id: 'rounded', icon: RectangleHorizontal },
    { id: 'ellipse', icon: Circle, key: 'O' },
    { id: 'diamond', icon: Diamond, key: 'D' },
    { id: 'arrow', icon: ArrowUpRight, key: 'A' },
    { id: 'line', icon: Minus, key: 'L' },
  ],
  [
    { id: 'freedraw', icon: Pencil, key: 'P' },
    { id: 'marker', icon: Highlighter },
    { id: 'text', icon: Type, key: 'T' },
    { id: 'eraser', icon: Eraser, key: 'E' },
  ],
];

/** Werkzeugleiste unten in der Mitte (wie Macro Canvas). */
export function Toolbar({
  active,
  mention,
  onTool,
  onImage,
  onPdf,
  onMention,
  busy,
  mentionOnly,
}: {
  mentionOnly?: boolean;
  active: ToolId | null;
  mention: boolean;
  onTool: (id: ToolId) => void;
  onImage: () => void;
  onPdf: () => void;
  onMention: () => void;
  busy: boolean;
}) {
  return (
    <div className="canvas-toolbar" role="toolbar" aria-label="Werkzeuge">
      {!mentionOnly &&
        GROUPS.map((g, i) => (
          <div className="canvas-toolbar-group" key={i}>
            {g.map(({ id, icon: Icon, key }) => (
              <button
                key={id}
                className={`canvas-tb${active === id && !mention ? ' on' : ''}`}
                title={key ? `${t.canvas.tools[id]} · ${key}` : t.canvas.tools[id]}
                aria-label={t.canvas.tools[id]}
                aria-pressed={active === id && !mention}
                data-tool={id}
                onClick={() => onTool(id)}
              >
                <Icon size={17} strokeWidth={1.6} />
              </button>
            ))}
          </div>
        ))}
      <div className="canvas-toolbar-group">
        {!mentionOnly && (
          <>
            <button
              className="canvas-tb"
              title={t.canvas.image}
              aria-label={t.canvas.image}
              data-tool="image"
              onClick={onImage}
            >
              <ImagePlus size={17} strokeWidth={1.6} />
            </button>
            <button
              className="canvas-tb"
              title={t.canvas.pdf}
              aria-label={t.canvas.pdf}
              data-tool="pdf"
              onClick={onPdf}
              disabled={busy}
            >
              <FileText size={17} strokeWidth={1.6} />
            </button>
          </>
        )}
        <button
          className={`canvas-tb${mention ? ' on' : ''}`}
          title={t.canvas.tools.mention}
          aria-label={t.canvas.tools.mention}
          aria-pressed={mention}
          data-tool="mention"
          onClick={onMention}
        >
          <AtSign size={17} strokeWidth={1.6} />
        </button>
      </div>
    </div>
  );
}

/** Glättung für Freihand: Stufen 0–1. */
export const SMOOTH_LEVELS = [0, 0.4, 0.7, 1] as const;

export function SmoothingControl({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="canvas-smooth" role="radiogroup" aria-label={t.canvas.smoothing}>
      <span className="canvas-smooth-label">{t.canvas.smoothing}</span>
      {SMOOTH_LEVELS.map((v, i) => (
        <button
          key={v}
          role="radio"
          aria-checked={Math.abs(value - v) < 0.05}
          className={Math.abs(value - v) < 0.05 ? 'on' : ''}
          onClick={() => onChange(v)}
        >
          {t.canvas.smoothLevels[i]}
        </button>
      ))}
    </div>
  );
}
