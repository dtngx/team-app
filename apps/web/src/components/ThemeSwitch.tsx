import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { applyTheme, readTheme, type Theme } from '../lib/theme';

const listeners = new Set<(v: Theme) => void>();

/** Hell / Dunkel / System als Segment-Umschalter. Mehrere Exemplare bleiben im Gleichklang. */
export function ThemeSwitch({ labels = true }: { labels?: boolean }) {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const choose = (v: Theme) => {
    applyTheme(v);
    listeners.forEach((l) => l(v));
  };
  useEffect(() => {
    listeners.add(setTheme);
    return () => void listeners.delete(setTheme);
  }, []);
  const items: { v: Theme; label: string; Icon: typeof Sun }[] = [
    { v: 'light', label: t.nav.themeLight, Icon: Sun },
    { v: 'dark', label: t.nav.themeDark, Icon: Moon },
    { v: 'system', label: t.nav.themeSystem, Icon: Monitor },
  ];
  return (
    <div className="theme-seg" role="radiogroup" aria-label={t.me.appearance}>
      {items.map(({ v, label, Icon }) => (
        <button
          key={v}
          role="radio"
          aria-checked={theme === v}
          className={theme === v ? 'on' : undefined}
          onClick={() => choose(v)}
          title={label}
        >
          <Icon aria-hidden />
          {labels && label}
        </button>
      ))}
    </div>
  );
}
