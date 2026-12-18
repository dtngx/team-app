import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { isoWeek } from '../lib/times';

/** Uhrzeit, Wochentag, Datum und Kalenderwoche am Fuß der Seitenleiste. */
export function SideClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    // Zum Minutenwechsel aktualisieren, danach jede Minute.
    let timer = 0;
    const tick = () => {
      const d = new Date();
      setNow(d);
      timer = window.setTimeout(tick, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()));
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="side-clock" aria-label={t.nav.clock}>
      <time className="sc-time" dateTime={now.toISOString()}>
        {now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
      </time>
      <span className="sc-date">
        <span>
          {now.toLocaleDateString('de-DE', { weekday: 'long' })}
          <b className="sc-kw">{t.nav.kw(isoWeek(now))}</b>
        </span>
        <span>
          {now.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}
        </span>
      </span>
    </div>
  );
}
