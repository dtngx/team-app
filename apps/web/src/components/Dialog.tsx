import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { t } from '../i18n';

/** Dialog mit Kopf, Inhalt und Fußleiste; Escape oder Klick daneben schließt. */
export function Dialog({
  title,
  onClose,
  children,
  foot,
  className = 'cal-dialog',
}: {
  title: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
  foot: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head">
          <b>{title}</b>
          <button className="icon-btn" onClick={onClose} aria-label={t.calendar.cancel}>
            <X />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        <div className="dialog-foot">{foot}</div>
      </div>
    </div>
  );
}
