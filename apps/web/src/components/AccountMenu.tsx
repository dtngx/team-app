import type { MembershipDto, MeDto } from '@team-app/shared';
import { Link } from '@tanstack/react-router';
import { Keyboard, LogOut, Settings, Shield, SunMoon, User } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { avatarColor, initials } from '../lib/workspace';
import { ThemeSwitch } from './ThemeSwitch';

/**
 * Kontomenü am Profilbild oben rechts: wer bin ich, wo stelle ich etwas ein, Darstellung,
 * Tastenkürzel, Abmelden. Alles an einer Stelle statt verteilt in der Seitenleiste.
 */
export function AccountMenu(props: {
  me: MeDto;
  current?: MembershipDto;
  anchor: HTMLElement | null;
  onKeys: () => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const { me, current, anchor, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 56, right: 16 });

  useLayoutEffect(() => {
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    setPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const n = e.target as Node;
      if (ref.current?.contains(n) || anchor?.contains(n)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('.item')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchor, onClose]);

  const role = me.instanceRole === 'admin' ? t.me.instanceAdmin : current && t.roles[current.role];

  return (
    <div
      ref={ref}
      className="popover account-menu"
      role="menu"
      aria-label={t.me.menu}
      style={{ top: pos.top, right: pos.right }}
    >
      <div className="am-head">
        <span className="av" style={{ background: avatarColor(me.user.id) }}>
          {initials(me.user.name)}
        </span>
        <span style={{ minWidth: 0 }}>
          <b>{me.user.name}</b>
          <small>{me.user.email}</small>
        </span>
        {role && <span className="am-role">{role}</span>}
      </div>
      <Link to="/konto" className="item" role="menuitem" onClick={onClose}>
        <User />
        {t.me.profile}
      </Link>
      {current?.role === 'admin' && (
        <Link
          to="/w/$id/einstellungen"
          params={{ id: current.id }}
          className="item"
          role="menuitem"
          onClick={onClose}
        >
          <Settings />
          {t.me.workspaceSettings}
        </Link>
      )}
      {me.instanceRole === 'admin' && (
        <Link to="/verwaltung" className="item" role="menuitem" onClick={onClose}>
          <Shield />
          {t.nav.admin}
        </Link>
      )}
      <div className="am-theme">
        <SunMoon aria-hidden />
        {t.me.appearance}
        <ThemeSwitch labels={false} />
      </div>
      <button
        className="item"
        role="menuitem"
        onClick={() => {
          onClose();
          props.onKeys();
        }}
      >
        <Keyboard />
        {t.me.shortcuts}
        <kbd>?</kbd>
      </button>
      <hr />
      <button className="item" role="menuitem" onClick={props.onSignOut}>
        <LogOut />
        {t.nav.signOut}
      </button>
    </div>
  );
}
