import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { AuthLayout } from '../components/AuthLayout';
import { TwoFactorForm } from '../components/TwoFactorForm';
import { t } from '../i18n';

/** 2FA für Konten mit Passwort einrichten (Pflicht vor der ersten Nutzung). */
export function TwoFactorSetupPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <AuthLayout title={t.twoFactor.title} sub={t.twoFactor.sub}>
      <TwoFactorForm
        onDone={async () => {
          queryClient.removeQueries({ queryKey: ['me'] });
          await navigate({ to: '/' });
        }}
      />
    </AuthLayout>
  );
}
