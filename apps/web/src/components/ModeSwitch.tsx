import { t } from '../i18n';

/** Umschalter Tag / Woche / Monat (Zeiten, Räume). */
export function ModeSwitch<M extends string>({
  mode,
  onChange,
  modes = ['tag', 'woche', 'monat'] as unknown as M[],
}: {
  mode: M;
  onChange: (m: M) => void;
  modes?: M[];
}) {
  return (
    <div className="seg" role="tablist" aria-label={t.times.view}>
      {modes.map((k) => (
        <button
          key={k}
          role="tab"
          aria-selected={mode === k}
          className={mode === k ? 'on' : ''}
          onClick={() => onChange(k)}
        >
          {t.times.modes[k] ?? k}
        </button>
      ))}
    </div>
  );
}
