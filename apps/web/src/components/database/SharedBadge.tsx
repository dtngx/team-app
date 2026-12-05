import { Building2 } from 'lucide-react';
import { t } from '../../i18n';

/** Kennzeichen für Inhalte, die ein anderes Büro geteilt hat. */
export function SharedBadge({ name }: { name: string }) {
  return (
    <span className="shared-badge" title={t.modules.sharedFrom(name)}>
      <Building2 size={12} aria-hidden />
      {t.modules.sharedFrom(name)}
    </span>
  );
}
