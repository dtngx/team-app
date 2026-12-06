import {
  instanceRoles,
  workspaceKinds,
  type AuditDto,
  type InstanceRole,
  type UserAdminDto,
  type WorkspaceKind,
  type WorkspaceRole,
} from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { useMe } from '../lib/queries';

type Tab = 'workspaces' | 'users' | 'audit';
type WorkspaceRow = {
  id: string;
  name: string;
  kind: WorkspaceKind;
  role: WorkspaceRole | null;
  members: number;
};

export function AdminPage() {
  const [tab, setTab] = useState<Tab>('workspaces');
  return (
    <div className="wrap">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <h1 className="h1">{t.admin.title}</h1>
          <p className="sub">{t.admin.sub}</p>
        </div>
        <Link className="btn" to="/einrichtung" search={{ schritt: 'workspaces' }}>
          {t.setup.reopen}
        </Link>
      </div>
      <div className="tabs" role="tablist">
        {(
          [
            ['workspaces', t.admin.tabWorkspaces],
            ['users', t.admin.tabUsers],
            ['audit', t.admin.tabAudit],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={`tab${tab === key ? ' on' : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'workspaces' && <Workspaces />}
      {tab === 'users' && <Users />}
      {tab === 'audit' && <Audit />}
    </div>
  );
}

function Workspaces() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['workspaces'],
    queryFn: () => api<WorkspaceRow[]>('/api/workspaces'),
  });
  const [name, setName] = useState('');
  const [kind, setKind] = useState<WorkspaceKind>('partei');
  const [error, setError] = useState('');
  const create = useMutation({
    mutationFn: () => api('/api/workspaces', { method: 'POST', body: { name, kind } }),
    onSuccess: async () => {
      setName('');
      await qc.invalidateQueries({ queryKey: ['workspaces'] });
    },
    onError: (e) => setError(errorText(e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    create.mutate();
  };

  return (
    <>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>{t.admin.name}</th>
              <th>{t.admin.kind}</th>
              <th>{t.admin.members}</th>
              <th>{t.admin.yourRole}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((w) => (
              <tr key={w.id}>
                <td style={{ fontWeight: 500 }}>{w.name}</td>
                <td>{t.kinds[w.kind]}</td>
                <td className="mono">{w.members}</td>
                <td className="muted">{w.role ? t.roles[w.role] : '–'}</td>
                <td style={{ textAlign: 'right' }}>
                  <Link className="btn" to="/w/$id/mitglieder" params={{ id: w.id }}>
                    {t.admin.open}
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="h2">{t.admin.create}</h2>
      <form className="inline-form" onSubmit={submit}>
        <div className="field">
          <label htmlFor="ws-new">{t.admin.name}</label>
          <input
            id="ws-new"
            className="input"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field narrow">
          <label htmlFor="ws-kind">{t.admin.kind}</label>
          <select
            id="ws-kind"
            className="select"
            value={kind}
            onChange={(e) => setKind(e.target.value as WorkspaceKind)}
          >
            {workspaceKinds.map((k) => (
              <option key={k} value={k}>
                {t.kinds[k]}
              </option>
            ))}
          </select>
        </div>
        <button className="btn primary" style={{ height: 34 }} disabled={create.isPending}>
          {t.admin.add}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function Users() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const list = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api<UserAdminDto[]>('/api/admin/users'),
  });
  const [error, setError] = useState('');
  const update = useMutation({
    mutationFn: (v: { id: string; instanceRole?: InstanceRole; disabled?: boolean }) =>
      api(`/api/admin/users/${v.id}`, {
        method: 'PATCH',
        body: { instanceRole: v.instanceRole, disabled: v.disabled },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-users'] }),
    onError: (e) => setError(errorText(e)),
  });

  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>{t.admin.name}</th>
              <th>{t.admin.email}</th>
              <th>{t.admin.workspaces}</th>
              <th>{t.admin.twoFactor}</th>
              <th>{t.admin.instanceRole}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((u) => {
              const self = u.id === me?.user.id;
              return (
                <tr key={u.id} style={u.disabled ? { opacity: 0.55 } : undefined}>
                  <td style={{ fontWeight: 500 }}>
                    {u.name} {u.disabled && <span className="muted">({t.admin.disabled})</span>}
                  </td>
                  <td className="muted">{u.email}</td>
                  <td className="muted">{u.workspaces.join(', ') || '–'}</td>
                  <td>{u.twoFactorEnabled ? t.admin.yes : t.admin.no}</td>
                  <td>
                    <select
                      className="select"
                      value={u.instanceRole}
                      disabled={self}
                      aria-label={t.admin.instanceRole}
                      onChange={(e) =>
                        update.mutate({ id: u.id, instanceRole: e.target.value as InstanceRole })
                      }
                    >
                      {instanceRoles.map((r) => (
                        <option key={r} value={r}>
                          {r === 'admin' ? t.admin.instanceAdmin : t.admin.person}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {!self && (
                      <button
                        className="btn"
                        onClick={() => update.mutate({ id: u.id, disabled: !u.disabled })}
                      >
                        {u.disabled ? t.admin.enable : t.admin.disable}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Audit() {
  const list = useQuery({
    queryKey: ['audit'],
    queryFn: () => api<AuditDto[]>('/api/admin/audit'),
  });
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>{t.admin.time}</th>
            <th>{t.admin.actor}</th>
            <th>{t.admin.action}</th>
            <th>{t.admin.workspace}</th>
            <th>{t.admin.details}</th>
          </tr>
        </thead>
        <tbody>
          {(list.data ?? []).map((a) => (
            <tr key={a.id}>
              <td className="mono muted">{new Date(a.at).toLocaleString('de-DE')}</td>
              <td>{a.actor ?? '–'}</td>
              <td>{t.admin.actions[a.action] ?? a.action}</td>
              <td className="muted">{a.workspace ?? '–'}</td>
              <td className="mono muted" style={{ whiteSpace: 'normal' }}>
                {formatDetails(a.details)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Protokolldetails lesbar machen (ohne interne IDs). */
function formatDetails(details: Record<string, unknown> | null): string {
  if (!details) return '';
  return Object.entries(details)
    .map(([key, value]) => {
      if (key === 'grants' && Array.isArray(value)) return `${value.length} Workspace(s)`;
      if (key === 'instanceAdmin') return value ? t.admin.instanceAdmin : '';
      if (key === 'role' || key === 'von' || key === 'zu') {
        const label = t.roles[value as WorkspaceRole] ?? String(value);
        return key === 'role' ? label : `${key} ${label}`;
      }
      if (key === 'kind') return t.kinds[value as WorkspaceKind] ?? String(value);
      if (key === 'disabled') return value ? t.admin.disabled : t.admin.enable;
      if (key === 'instanceRole') return value === 'admin' ? t.admin.instanceAdmin : t.admin.person;
      return String(value);
    })
    .filter(Boolean)
    .join(' · ');
}
