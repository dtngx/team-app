import { Link, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { AuthLayout } from '../components/AuthLayout';
import { t } from '../i18n';
import { authClient } from '../lib/auth-client';

/** Zweiter Schritt der Anmeldung: TOTP-Code oder Wiederherstellungscode. */
export function TwoFactorVerifyPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState('');
  const [trust, setTrust] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = backup
      ? await authClient.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice: trust })
      : await authClient.twoFactor.verifyTotp({ code: code.trim(), trustDevice: trust });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? 'Code ungültig.');
    queryClient.removeQueries({ queryKey: ['me'] });
    await navigate({ to: '/' });
  };

  return (
    <AuthLayout title={t.auth.codeTitle} sub={backup ? t.auth.backupSub : t.auth.codeSub}>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="code">{t.auth.code}</label>
          <input
            id="code"
            className="input code"
            inputMode={backup ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            autoFocus
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
        <label className="note" style={{ display: 'flex', gap: 8, margin: '0 0 12px' }}>
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          {t.auth.trustDevice}
        </label>
        <button className="btn primary wide" disabled={busy}>
          {t.auth.confirm}
        </button>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>
      <p
        className="note"
        style={{ marginTop: 16, display: 'flex', justifyContent: 'space-between' }}
      >
        <button onClick={() => (setBackup(!backup), setCode(''))}>
          {backup ? t.auth.useTotp : t.auth.useBackup}
        </button>
        <Link to="/anmelden">{t.auth.back}</Link>
      </p>
    </AuthLayout>
  );
}
