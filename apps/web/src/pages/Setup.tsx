import {
  workspaceKinds,
  workspaceRoles,
  type ConfigDto,
  type InviteResultDto,
  type MeDto,
  type SetupDto,
  type WorkspaceKind,
  type WorkspaceRole,
} from '@team-app/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Plus,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { MicrosoftLogo } from '../components/AuthLayout';
import { Toasts } from '../components/Toasts';
import { TwoFactorForm } from '../components/TwoFactorForm';
import { t } from '../i18n';
import { api, ApiError, errorText } from '../lib/api';
import { authClient } from '../lib/auth-client';
import { configQuery } from '../lib/queries';
import { toast } from '../lib/toast';

export const SETUP_STEPS = [
  'zugang',
  'instanz',
  'konto',
  'sicherheit',
  'workspaces',
  'vertretung',
  'microsoft',
  'mitglieder',
  'fertig',
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
const PRE: SetupStep[] = ['zugang', 'instanz', 'konto'];

export type SetupSearch = { code?: string; schritt?: SetupStep; outlook?: string };

const DEFAULT_WORKSPACES: WsRow[] = [
  { key: 'a', name: 'KEKS ARCHITEKTEN', kind: 'partei', join: 'admin' },
  { key: 'b', name: 'Invention Architekten', kind: 'partei', join: null },
  { key: 'c', name: 'studio T', kind: 'partei', join: null },
  { key: 'd', name: 'Büro E2', kind: 'gemeinsam', join: 'admin' },
];

/** Einrichtungsassistent beim ersten Start (und später erneut aufrufbar für Instanz-Admins). */
export function SetupPage() {
  const search = useSearch({ from: '/einrichtung' });
  const navigate = useNavigate();
  const qc = useQueryClient();
  const config = useQuery({ ...configQuery, staleTime: 0 });
  const pre = config.data?.setupNeeded ?? false;
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<MeDto>('/api/me'),
    retry: false,
    enabled: config.isSuccess && !pre,
  });
  const admin = me.data?.instanceRole === 'admin' && !me.data.needsTwoFactorSetup;
  const setup = useQuery({
    queryKey: ['setup'],
    queryFn: () => api<SetupDto>('/api/admin/setup'),
    enabled: admin,
  });
  const [code, setCode] = useState(search.code ?? '');
  const [instanceName, setInstanceName] = useState('');

  useEffect(() => {
    if (config.data && !instanceName) {
      setInstanceName(
        config.data.instanceName === 'Team-App' && pre ? '' : config.data.instanceName,
      );
    }
  }, [config.data, instanceName, pre]);

  // Ohne Sitzung zur Anmeldung, ohne Admin-Rolle zur App.
  useEffect(() => {
    if (!config.isSuccess || pre) return;
    if (me.error instanceof ApiError && me.error.status === 401) {
      void navigate({ to: '/anmelden' });
    } else if (me.data && me.data.instanceRole !== 'admin') {
      void navigate({ to: '/' });
    }
  }, [config.isSuccess, pre, me.error, me.data, navigate]);

  if (config.isPending || (!pre && (me.isPending || (admin && setup.isPending)))) {
    return <div className="center">{t.app.loading}</div>;
  }
  if (!pre && !me.data) return <div className="center">{t.app.loading}</div>;

  const needs2fa = Boolean(me.data?.needsTwoFactorSetup);
  const requested = search.schritt;
  let step: SetupStep;
  if (pre) step = requested && PRE.includes(requested) ? requested : 'zugang';
  else if (needs2fa) step = 'sicherheit';
  else step = requested && !PRE.includes(requested) ? requested : 'sicherheit';
  // Ohne gültigen Code nicht über den ersten Schritt hinaus.
  if (pre && step !== 'zugang' && !code) step = 'zugang';

  const index = SETUP_STEPS.indexOf(step);
  const go = (s: SetupStep) =>
    navigate({ to: '/einrichtung', search: { schritt: s }, replace: false });
  const next = () => go(SETUP_STEPS[index + 1]!);
  const back = index > 0 && !(index === 3 && !pre) ? () => go(SETUP_STEPS[index - 1]!) : null;

  const reachable = (s: SetupStep) => {
    const i = SETUP_STEPS.indexOf(s);
    if (pre) return i <= index;
    if (needs2fa) return s === 'sicherheit';
    return i >= 3;
  };
  const done = (s: SetupStep) => {
    const i = SETUP_STEPS.indexOf(s);
    if (!pre && i < 3) return true;
    if (!pre && s === 'sicherheit') return !needs2fa;
    return i < index;
  };

  const name = (pre ? instanceName : setup.data?.instanceName) || config.data!.instanceName;

  return (
    <div className="setup">
      <aside className="setup-rail">
        <div className="setup-brand">
          <div className="logo">{(name[0] ?? 'T').toUpperCase()}</div>
          <div>
            <div className="setup-brand-name">{name}</div>
            <div className="setup-brand-sub">{t.setup.title}</div>
          </div>
        </div>
        <ol className="setup-steps">
          {SETUP_STEPS.map((s, i) => {
            const state = s === step ? 'on' : done(s) ? 'done' : '';
            return (
              <li key={s}>
                <button
                  type="button"
                  className={`setup-step ${state}`}
                  disabled={!reachable(s) && s !== step}
                  aria-current={s === step ? 'step' : undefined}
                  onClick={() => s !== step && go(s)}
                >
                  <span className="setup-num">{state === 'done' ? <Check /> : i + 1}</span>
                  <span>
                    <span className="setup-step-title">{t.setup.steps[s].title}</span>
                    <span className="setup-step-hint">{t.setup.steps[s].hint}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="setup-saved">{t.setup.saved}</p>
      </aside>

      <main className="setup-main">
        <div className="setup-progress" aria-hidden="true">
          {SETUP_STEPS.map((s, i) => (
            <span key={s} className={i <= index ? 'on' : ''} />
          ))}
        </div>
        <div className="setup-content">
          <div className="setup-eyebrow">
            {t.setup.stepOf(index + 1, SETUP_STEPS.length)} · {t.setup.steps[step].title}
          </div>
          {step === 'zugang' && <CodeStep code={code} setCode={setCode} onNext={next} />}
          {step === 'instanz' && (
            <InstanceStep
              config={config.data!}
              name={instanceName}
              setName={setInstanceName}
              back={back}
              onNext={next}
            />
          )}
          {step === 'konto' && (
            <AccountStep
              config={config.data!}
              code={code}
              instanceName={instanceName}
              back={back}
              onDone={async () => {
                await qc.invalidateQueries({ queryKey: ['config'] });
                qc.removeQueries({ queryKey: ['me'] });
                await navigate({ to: '/einrichtung', search: { schritt: 'sicherheit' } });
              }}
            />
          )}
          {step === 'sicherheit' && (
            <SecurityStep
              me={me.data!}
              onNext={async () => {
                await qc.invalidateQueries({ queryKey: ['me'] });
                await go('workspaces');
              }}
            />
          )}
          {step === 'workspaces' && setup.data && (
            <WorkspacesStep setup={setup.data} back={back} onNext={next} />
          )}
          {step === 'vertretung' && setup.data && (
            <DeputyStep setup={setup.data} me={me.data!} back={back} onNext={next} />
          )}
          {step === 'microsoft' && setup.data && (
            <MicrosoftStep setup={setup.data} result={search.outlook} back={back} onNext={next} />
          )}
          {step === 'mitglieder' && setup.data && (
            <MembersStep setup={setup.data} back={back} onNext={next} />
          )}
          {step === 'fertig' && setup.data && (
            <DoneStep
              setup={setup.data}
              me={me.data!}
              back={back}
              onFinish={async () => {
                await api('/api/admin/setup/complete', { method: 'POST' });
                await qc.invalidateQueries({ queryKey: ['me'] });
                await qc.invalidateQueries({ queryKey: ['setup'] });
                await navigate({ to: '/' });
              }}
            />
          )}
        </div>
      </main>
      <Toasts />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Bausteine                                                          */
/* ------------------------------------------------------------------ */

function Head({ title, sub, optional }: { title: string; sub: ReactNode; optional?: boolean }) {
  return (
    <header className="setup-head">
      <h1 className="h1">
        {title}
        {optional && <span className="setup-optional">{t.setup.optional}</span>}
      </h1>
      <p className="sub">{sub}</p>
    </header>
  );
}

function Footer({
  back,
  skip,
  next,
  nextLabel = t.setup.next,
  busy,
  form,
}: {
  back?: (() => void) | null;
  skip?: () => void;
  next?: () => void;
  nextLabel?: string;
  busy?: boolean;
  /** Weiter-Knopf sendet dieses Formular ab. */
  form?: string;
}) {
  return (
    <footer className="setup-foot">
      {back ? (
        <button type="button" className="btn ghost" onClick={back}>
          <ArrowLeft />
          {t.setup.back}
        </button>
      ) : (
        <span />
      )}
      <div className="setup-foot-right">
        {skip && (
          <button type="button" className="btn ghost" onClick={skip}>
            {t.setup.skip}
          </button>
        )}
        {(next || form) && (
          <button
            type={form ? 'submit' : 'button'}
            form={form}
            className="btn primary"
            disabled={busy}
            onClick={form ? undefined : next}
          >
            {nextLabel}
            <ArrowRight />
          </button>
        )}
      </div>
    </footer>
  );
}

function ErrorText({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p className="error" role="alert">
      {text}
    </p>
  );
}

function Check2({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className={`setup-check ${ok ? 'ok' : 'warn'}`}>
      {ok ? <CircleCheck /> : <CircleAlert />}
      <span>{label}</span>
    </div>
  );
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text).then(() => toast(t.setup.copied));
}

/* ------------------------------------------------------------------ */
/* Schritte vor dem ersten Konto                                      */
/* ------------------------------------------------------------------ */

function CodeStep({
  code,
  setCode,
  onNext,
}: {
  code: string;
  setCode: (v: string) => void;
  onNext: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/setup/check', { method: 'POST', body: { code } });
      onNext();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Head title={t.setup.codeTitle} sub={t.setup.codeSub} />
      <form id="setup-form" onSubmit={submit}>
        <div className="field">
          <label htmlFor="setup-code">{t.setup.code}</label>
          <input
            id="setup-code"
            className="input code setup-code"
            required
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
        </div>
        <p className="note">{t.setup.codeWhere}</p>
        <ErrorText text={error} />
      </form>
      <Footer form="setup-form" busy={busy} />
    </>
  );
}

function InstanceStep({
  config,
  name,
  setName,
  back,
  onNext,
}: {
  config: ConfigDto;
  name: string;
  setName: (v: string) => void;
  back: (() => void) | null;
  onNext: () => void;
}) {
  const target = new URL(config.publicUrl);
  const originOk = target.origin === window.location.origin;
  const https = target.protocol === 'https:';
  return (
    <>
      <Head title={t.setup.instanceTitle} sub={t.setup.instanceSub} />
      <form
        id="setup-form"
        onSubmit={(e) => {
          e.preventDefault();
          onNext();
        }}
      >
        <div className="field">
          <label htmlFor="setup-name">{t.setup.instanceName}</label>
          <input
            id="setup-name"
            className="input"
            required
            maxLength={60}
            placeholder="KEKS ARCHITEKTEN"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <span className="note">{t.setup.instanceNameHint}</span>
        </div>
        <div className="field">
          <label>{t.setup.address}</label>
          <div className="setup-readonly mono">{target.host}</div>
          <span className="note">{t.setup.addressHint}</span>
        </div>
        <div className="setup-checks">
          <Check2
            ok={originOk}
            label={originOk ? t.setup.checkOrigin : t.setup.checkOriginBad(window.location.origin)}
          />
          <Check2 ok={https} label={https ? t.setup.checkHttps : t.setup.checkHttpsBad} />
        </div>
      </form>
      <Footer back={back} form="setup-form" />
    </>
  );
}

function AccountStep({
  config,
  code,
  instanceName,
  back,
  onDone,
}: {
  config: ConfigDto;
  code: string;
  instanceName: string;
  back: (() => void) | null;
  onDone: () => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const body = { code, instanceName: instanceName || 'Team-App', name, email };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== repeat) return setError(t.setup.passwordMismatch);
    setBusy(true);
    setError('');
    try {
      await api('/api/setup/admin', { method: 'POST', body: { ...body, password } });
      await onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const microsoft = async () => {
    if (!name.trim() || !email.trim()) {
      setError('Bitte Name und E-Mail eingeben.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/api/setup/admin', { method: 'POST', body });
      await authClient.signIn.social({
        provider: 'microsoft',
        callbackURL: '/einrichtung?schritt=workspaces',
        errorCallbackURL: '/einrichtung?schritt=konto',
      });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <>
      <Head title={t.setup.accountTitle} sub={t.setup.accountSub} />
      <form id="setup-form" onSubmit={submit}>
        <div className="setup-grid2">
          <div className="field">
            <label htmlFor="setup-person">{t.setup.name}</label>
            <input
              id="setup-person"
              className="input"
              required
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="setup-email">{t.setup.email}</label>
            <input
              id="setup-email"
              className="input"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>
        {config.microsoft && (
          <>
            <button type="button" className="btn wide" disabled={busy} onClick={microsoft}>
              <MicrosoftLogo />
              {t.setup.microsoft}
            </button>
            <p className="note">{t.setup.microsoftHint}</p>
            <div className="or">{t.setup.orPassword}</div>
          </>
        )}
        <div className="setup-grid2">
          <div className="field">
            <label htmlFor="setup-pw">{t.setup.password}</label>
            <input
              id="setup-pw"
              className="input"
              type="password"
              minLength={10}
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="setup-pw2">{t.setup.passwordRepeat}</label>
            <input
              id="setup-pw2"
              className="input"
              type="password"
              minLength={10}
              required
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
            />
          </div>
        </div>
        <ErrorText text={error} />
      </form>
      <Footer back={back} form="setup-form" nextLabel={t.setup.createAccount} busy={busy} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Schritte mit Konto                                                 */
/* ------------------------------------------------------------------ */

function SecurityStep({ me, onNext }: { me: MeDto; onNext: () => Promise<void> }) {
  return (
    <>
      <Head title={t.setup.securityTitle} sub={t.setup.securitySub} />
      {me.needsTwoFactorSetup ? (
        <div className="setup-narrow">
          <TwoFactorForm onDone={onNext} />
        </div>
      ) : (
        <>
          <div className="setup-checks">
            <Check2 ok label={me.hasPassword ? t.setup.securityDone : t.setup.securityMicrosoft} />
          </div>
          <Footer next={() => void onNext()} />
        </>
      )}
    </>
  );
}

type WsRow = {
  key: string;
  id?: string;
  name: string;
  kind: WorkspaceKind;
  join: WorkspaceRole | null;
};

function WorkspacesStep({
  setup,
  back,
  onNext,
}: {
  setup: SetupDto;
  back: (() => void) | null;
  onNext: () => void;
}) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<WsRow[]>(() =>
    setup.workspaces.length
      ? setup.workspaces.map((w) => ({ key: w.id, ...w, join: w.role }))
      : DEFAULT_WORKSPACES,
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const update = (key: string, patch: Partial<WsRow>) =>
    setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/admin/setup/workspaces', {
        method: 'PUT',
        body: {
          items: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, join: r.join })),
        },
      });
      await qc.invalidateQueries({ queryKey: ['setup'] });
      await qc.invalidateQueries({ queryKey: ['me'] });
      onNext();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Head title={t.setup.workspacesTitle} sub={t.setup.workspacesSub} />
      <form id="setup-form" onSubmit={submit}>
        <div className="setup-table" role="table">
          <div className="setup-tr setup-th" role="row">
            <span role="columnheader">{t.setup.wsName}</span>
            <span role="columnheader">{t.setup.wsKind}</span>
            <span role="columnheader">{t.setup.wsJoin}</span>
            <span />
          </div>
          {rows.map((r) => (
            <div className="setup-tr" role="row" key={r.key}>
              <div role="cell">
                <input
                  className="input"
                  required
                  aria-label={t.setup.wsName}
                  value={r.name}
                  onChange={(e) => update(r.key, { name: e.target.value })}
                />
                <span className="setup-cell-hint">{t.setup.wsKindHint[r.kind]}</span>
              </div>
              <div role="cell">
                <div className="seg" role="radiogroup" aria-label={t.setup.wsKind}>
                  {workspaceKinds.map((k) => (
                    <button
                      type="button"
                      key={k}
                      role="radio"
                      aria-checked={r.kind === k}
                      className={r.kind === k ? 'on' : ''}
                      disabled={Boolean(r.id)}
                      onClick={() => update(r.key, { kind: k })}
                    >
                      {t.kinds[k]}
                    </button>
                  ))}
                </div>
              </div>
              <div role="cell">
                <select
                  className="select"
                  aria-label={t.setup.wsJoin}
                  value={r.join ?? ''}
                  onChange={(e) =>
                    update(r.key, { join: (e.target.value || null) as WorkspaceRole | null })
                  }
                >
                  {workspaceRoles.map((role) => (
                    <option key={role} value={role}>
                      {t.roles[role]}
                    </option>
                  ))}
                  <option value="">{t.setup.wsNoJoin}</option>
                </select>
              </div>
              <div role="cell" className="setup-cell-end">
                {!r.id && rows.length > 1 && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t.setup.wsRemove}
                    title={t.setup.wsRemove}
                    onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}
                  >
                    <X />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn ghost setup-add"
          onClick={() =>
            setRows((r) => [
              ...r,
              { key: crypto.randomUUID(), name: '', kind: 'partei', join: 'admin' },
            ])
          }
        >
          <Plus />
          {t.setup.wsAdd}
        </button>
        <ErrorText text={error} />
      </form>
      <Footer back={back} form="setup-form" busy={busy} />
    </>
  );
}

function DeputyStep({
  setup,
  me,
  back,
  onNext,
}: {
  setup: SetupDto;
  me: MeDto;
  back: (() => void) | null;
  onNext: () => void;
}) {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [ws, setWs] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<InviteResultDto>('/api/admin/setup/deputy', {
        method: 'POST',
        body: { email, workspaceIds: ws },
      });
      if (res.kind === 'invitation') copy(res.link);
      setEmail('');
      setWs([]);
      await qc.invalidateQueries({ queryKey: ['setup'] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Head title={t.setup.deputyTitle} sub={t.setup.deputySub} optional />
      <form onSubmit={submit} className="setup-narrow">
        <div className="field">
          <label htmlFor="setup-deputy">{t.setup.deputyEmail}</label>
          <div className="setup-inline">
            <input
              id="setup-deputy"
              className="input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button className="btn" disabled={busy}>
              {t.setup.deputyInvite}
            </button>
          </div>
        </div>
        {setup.workspaces.length > 0 && (
          <fieldset className="setup-fieldset">
            <legend>{t.setup.deputyWorkspaces}</legend>
            <div className="setup-chips">
              {setup.workspaces.map((w) => {
                const on = ws.includes(w.id);
                return (
                  <label key={w.id} className={`setup-chip${on ? ' on' : ''}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        setWs((v) => (on ? v.filter((x) => x !== w.id) : [...v, w.id]))
                      }
                    />
                    {on && <Check />}
                    {w.name}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        <ErrorText text={error} />
      </form>

      <h2 className="h2">{t.setup.deputyList}</h2>
      <ul className="setup-list">
        <li>
          <span className="setup-avatar">{me.user.name[0]?.toUpperCase()}</span>
          <span className="setup-list-main">
            <strong>{me.user.name}</strong>
            <small>{me.user.email}</small>
          </span>
          <span className="setup-tag">{t.setup.deputyYou}</span>
        </li>
        {setup.deputies.map((d) => (
          <li key={d.email}>
            <span className="setup-avatar">{(d.name ?? d.email)[0]?.toUpperCase()}</span>
            <span className="setup-list-main">
              <strong>{d.name ?? d.email}</strong>
              {d.name && <small>{d.email}</small>}
            </span>
            {d.pending ? (
              <>
                <span className="setup-tag amber">{t.setup.deputyPending}</span>
                {d.link && (
                  <button
                    className="icon-btn"
                    title={t.setup.copy}
                    aria-label={t.setup.copy}
                    onClick={() => copy(d.link!)}
                  >
                    <Copy />
                  </button>
                )}
              </>
            ) : (
              <span className="setup-tag green">{t.setup.deputyActive}</span>
            )}
          </li>
        ))}
      </ul>
      <Footer
        back={back}
        skip={setup.deputies.length ? undefined : onNext}
        next={setup.deputies.length ? onNext : undefined}
      />
    </>
  );
}

function MicrosoftStep({
  setup,
  result,
  back,
  onNext,
}: {
  setup: SetupDto;
  result?: string;
  back: (() => void) | null;
  onNext: () => void;
}) {
  const [error, setError] = useState('');
  const parteien = setup.workspaces.filter((w) => w.kind === 'partei');
  useEffect(() => {
    if (result && t.setup.msResult[result]) toast(t.setup.msResult[result]);
  }, [result]);

  const connect = async (id: string) => {
    setError('');
    try {
      const { url } = await api<{ url: string }>(`/api/workspaces/${id}/outlook/connect`, {
        method: 'POST',
      });
      window.location.href = url;
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <Head title={t.setup.microsoftTitle} sub={t.setup.microsoftSub} optional />
      <section className="setup-card">
        <div className="setup-card-head">
          <MicrosoftLogo />
          <strong>{t.setup.msLogin}</strong>
          <span className={`setup-tag ${setup.microsoft ? 'green' : ''}`}>
            {setup.microsoft ? t.setup.msLoginOn : t.setup.msNotConnected}
          </span>
        </div>
        {!setup.microsoft && <p className="note">{t.setup.msLoginOff}</p>}
      </section>
      <section className="setup-card">
        <div className="setup-card-head">
          <strong>{t.setup.msOutlook}</strong>
        </div>
        <p className="note">{setup.outlook ? t.setup.msOutlookHint : t.setup.msNeedsLogin}</p>
        <ul className="setup-list flat">
          {parteien.map((w) => (
            <li key={w.id}>
              <span className="setup-list-main">
                <strong>{w.name}</strong>
              </span>
              {w.outlookConnected ? (
                <span className="setup-tag green">{t.setup.msConnected}</span>
              ) : (
                <button
                  className="btn"
                  disabled={!setup.outlook}
                  onClick={() => void connect(w.id)}
                >
                  {t.setup.msConnect}
                </button>
              )}
            </li>
          ))}
        </ul>
        <ErrorText text={error} />
      </section>
      <Footer back={back} next={onNext} />
    </>
  );
}

type MemberRow = { key: string; email: string; workspaceId: string; role: WorkspaceRole };
type MemberResult = { email: string; workspace: string; link: string | null };

function MembersStep({
  setup,
  back,
  onNext,
}: {
  setup: SetupDto;
  back: (() => void) | null;
  onNext: () => void;
}) {
  const qc = useQueryClient();
  const first = setup.workspaces.find((w) => w.role === 'admin') ?? setup.workspaces[0];
  const blank = (): MemberRow => ({
    key: crypto.randomUUID(),
    email: '',
    workspaceId: first?.id ?? '',
    role: 'member',
  });
  const [rows, setRows] = useState<MemberRow[]>(() => [blank(), blank()]);
  const [results, setResults] = useState<MemberResult[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const update = (key: string, patch: Partial<MemberRow>) =>
    setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const todo = rows.filter((r) => r.email.trim());
    if (!todo.length) return onNext();
    setBusy(true);
    setError('');
    const done: MemberResult[] = [];
    const failed: MemberRow[] = [];
    for (const r of todo) {
      try {
        const res = await api<InviteResultDto>(`/api/workspaces/${r.workspaceId}/members`, {
          method: 'POST',
          body: { email: r.email.trim(), role: r.role },
        });
        done.push({
          email: r.email.trim(),
          workspace: setup.workspaces.find((w) => w.id === r.workspaceId)?.name ?? '',
          link: res.kind === 'invitation' ? res.link : null,
        });
      } catch (err) {
        failed.push(r);
        setError(`${r.email}: ${errorText(err)}`);
      }
    }
    setResults((v) => [...v, ...done]);
    await qc.invalidateQueries({ queryKey: ['setup'] });
    setRows(failed.length ? failed : [blank()]);
    setBusy(false);
  };

  return (
    <>
      <Head title={t.setup.membersTitle} sub={t.setup.membersSub} optional />
      <form id="setup-members" onSubmit={submit}>
        <div className="setup-table members" role="table">
          <div className="setup-tr setup-th" role="row">
            <span role="columnheader">{t.setup.memberEmail}</span>
            <span role="columnheader">{t.setup.memberWorkspace}</span>
            <span role="columnheader">{t.setup.memberRole}</span>
            <span />
          </div>
          {rows.map((r) => (
            <div className="setup-tr" role="row" key={r.key}>
              <div role="cell">
                <input
                  className="input"
                  type="email"
                  placeholder="name@buero.de"
                  aria-label={t.setup.memberEmail}
                  value={r.email}
                  onChange={(e) => update(r.key, { email: e.target.value })}
                />
              </div>
              <div role="cell">
                <select
                  className="select"
                  aria-label={t.setup.memberWorkspace}
                  value={r.workspaceId}
                  onChange={(e) => update(r.key, { workspaceId: e.target.value })}
                >
                  {setup.workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div role="cell">
                <select
                  className="select"
                  aria-label={t.setup.memberRole}
                  value={r.role}
                  onChange={(e) => update(r.key, { role: e.target.value as WorkspaceRole })}
                >
                  {workspaceRoles.map((role) => (
                    <option key={role} value={role}>
                      {t.roles[role]}
                    </option>
                  ))}
                </select>
              </div>
              <div role="cell" className="setup-cell-end">
                {rows.length > 1 && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t.setup.wsRemove}
                    title={t.setup.wsRemove}
                    onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}
                  >
                    <X />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="setup-inline">
          <button
            type="button"
            className="btn ghost setup-add"
            onClick={() => setRows((r) => [...r, blank()])}
          >
            <Plus />
            {t.setup.memberAdd}
          </button>
          <button className="btn" disabled={busy || !rows.some((r) => r.email.trim())}>
            {t.setup.memberCreate}
          </button>
        </div>
        <ErrorText text={error} />
      </form>

      {results.length > 0 && (
        <>
          <h2 className="h2">{t.setup.links}</h2>
          <ul className="setup-list">
            {results.map((r) => (
              <li key={`${r.email}-${r.workspace}`}>
                <span className="setup-avatar">{r.email[0]?.toUpperCase()}</span>
                <span className="setup-list-main">
                  <strong>{r.email}</strong>
                  <small>{r.workspace}</small>
                </span>
                {r.link ? (
                  <button className="btn" onClick={() => copy(r.link!)}>
                    <Copy />
                    {t.setup.copy}
                  </button>
                ) : (
                  <span className="setup-tag green">{t.setup.memberAdded}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <Footer
        back={back}
        skip={results.length ? undefined : onNext}
        next={results.length ? onNext : undefined}
      />
    </>
  );
}

function DoneStep({
  setup,
  me,
  back,
  onFinish,
}: {
  setup: SetupDto;
  me: MeDto;
  back: (() => void) | null;
  onFinish: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const parteien = setup.workspaces.filter((w) => w.kind === 'partei');
  const admins = [me.user.name, ...setup.deputies.map((d) => d.name ?? d.email)];
  const rows: [string, ReactNode][] = [
    [t.setup.sumInstance, `${setup.instanceName} · ${new URL(setup.publicUrl).host}`],
    [t.setup.sumAdmins, admins.join(', ')],
    [t.setup.sumWorkspaces, setup.workspaces.map((w) => w.name).join(', ') || '–'],
    [
      t.setup.sumMicrosoft,
      setup.microsoft
        ? t.setup.sumOutlook(parteien.filter((w) => w.outlookConnected).length, parteien.length)
        : t.setup.msNotConnected,
    ],
    [t.setup.sumInvites, t.setup.sumInvitesOpen(setup.invitations)],
  ];
  return (
    <>
      <Head title={t.setup.doneTitle} sub={t.setup.doneSub} />
      <dl className="setup-summary">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <Footer
        back={back}
        busy={busy}
        nextLabel={t.setup.finish}
        next={() => {
          setBusy(true);
          void onFinish().finally(() => setBusy(false));
        }}
      />
    </>
  );
}
