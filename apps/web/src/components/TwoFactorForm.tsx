import { useState, type FormEvent } from 'react';
import QRCode from 'react-qr-code';
import { t } from '../i18n';
import { authClient } from '../lib/auth-client';

/** 2FA einrichten: Passwort bestätigen, QR-Code scannen, Code eingeben. */
export function TwoFactorForm({ onDone }: { onDone: () => void | Promise<void> }) {
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ totpURI: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await authClient.twoFactor.enable({ password });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? 'Passwort falsch.');
    if (res.data && 'totpURI' in res.data) setSetup(res.data);
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await authClient.twoFactor.verifyTotp({ code: code.trim() });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? 'Code ungültig.');
    await onDone();
  };

  const secret = setup ? new URL(setup.totpURI).searchParams.get('secret') : null;

  return (
    <>
      {!setup ? (
        <form onSubmit={start}>
          <p>{t.twoFactor.confirmPassword}</p>
          <div className="field">
            <label htmlFor="tf-password">{t.auth.password}</label>
            <input
              id="tf-password"
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button className="btn primary wide" disabled={busy}>
            {t.twoFactor.next}
          </button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p>{t.twoFactor.scan}</p>
          <div className="qr">
            <QRCode value={setup.totpURI} size={168} />
          </div>
          <p className="note">
            {t.twoFactor.manual} <span className="mono">{secret}</span>
          </p>
          <h2 className="h2" style={{ marginTop: 16 }}>
            {t.twoFactor.backupTitle}
          </h2>
          <p className="note">{t.twoFactor.backupHint}</p>
          <div className="codes">
            {setup.backupCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
          <div className="field">
            <label htmlFor="tf-code">{t.auth.code}</label>
            <input
              id="tf-code"
              className="input code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          <button className="btn primary wide" disabled={busy}>
            {t.twoFactor.activate}
          </button>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
