import {
  workspaceRoles,
  type InviteResultDto,
  type MemberDto,
  type PendingInvitationDto,
  type WorkspaceRole,
} from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { useMe } from '../lib/queries';
import { avatarColor, initials } from '../lib/workspace';
import { copyText } from '../lib/polyfills';
import { confirmAction } from '../lib/confirm';

const date = (iso: string) => new Date(iso).toLocaleDateString('de-DE');

export function MembersPage() {
  const { id } = useParams({ from: '/app/w/$id/mitglieder' });
  const { data: me } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ws = me?.workspaces.find((w) => w.id === id);
  const isAdmin = ws?.role === 'admin' || me?.instanceRole === 'admin';

  const members = useQuery({
    queryKey: ['members', id],
    queryFn: () => api<MemberDto[]>(`/api/workspaces/${id}/members`),
  });
  const pending = useQuery({
    queryKey: ['invitations', id],
    queryFn: () => api<PendingInvitationDto[]>(`/api/workspaces/${id}/invitations`),
    enabled: isAdmin,
  });

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('member');
  const [result, setResult] = useState<{ email: string; res: InviteResultDto } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['members', id] }),
      qc.invalidateQueries({ queryKey: ['invitations', id] }),
      qc.invalidateQueries({ queryKey: ['me'] }),
    ]);

  const invite = useMutation({
    mutationFn: () =>
      api<InviteResultDto>(`/api/workspaces/${id}/members`, {
        method: 'POST',
        body: { email, role },
      }),
    onSuccess: async (res) => {
      setResult({ email, res });
      setEmail('');
      setCopied(false);
      await refresh();
    },
    onError: (e) => setError(errorText(e)),
  });
  const change = useMutation({
    mutationFn: (v: { userId: string; role: WorkspaceRole }) =>
      api(`/api/workspaces/${id}/members/${v.userId}`, { method: 'PATCH', body: { role: v.role } }),
    onSuccess: refresh,
    onError: (e) => setError(errorText(e)),
  });
  const remove = useMutation({
    mutationFn: (userId: string) =>
      api(`/api/workspaces/${id}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: async (_d, userId) => {
      await refresh();
      if (userId === me?.user.id) await navigate({ to: '/' });
    },
    onError: (e) => setError(errorText(e)),
  });
  const revoke = useMutation({
    mutationFn: (invId: string) =>
      api(`/api/workspaces/${id}/invitations/${invId}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: (e) => setError(errorText(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    invite.mutate();
  };

  const copy = async (link: string) => {
    try {
      await copyText(link);
      setCopied(true);
    } catch {
      /* Kopieren nicht erlaubt: Link bleibt sichtbar */
    }
  };

  const list = members.data ?? [];
  return (
    <div className="wrap">
      <h1 className="h1">{t.members.title}</h1>
      <p className="sub">{t.members.sub(list.length, ws?.name ?? '')}</p>

      {isAdmin && (
        <div className="card" style={{ marginTop: 20 }}>
          <form className="inline-form" onSubmit={submit}>
            <div className="field">
              <label htmlFor="inv-email">{t.members.email}</label>
              <input
                id="inv-email"
                className="input"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="field narrow">
              <label htmlFor="inv-role">{t.members.role}</label>
              <select
                id="inv-role"
                className="select"
                value={role}
                onChange={(e) => setRole(e.target.value as WorkspaceRole)}
              >
                {workspaceRoles.map((r) => (
                  <option key={r} value={r}>
                    {t.roles[r]}
                  </option>
                ))}
              </select>
            </div>
            <button className="btn primary" disabled={invite.isPending} style={{ height: 34 }}>
              {t.members.send}
            </button>
          </form>
          {result?.res.kind === 'member' && (
            <p className="note" style={{ marginTop: 10 }}>
              {t.members.added(result.email)}
            </p>
          )}
          {result?.res.kind === 'invitation' && (
            <>
              <p className="note" style={{ marginTop: 10 }}>
                {t.members.linkHint(result.email)}
              </p>
              <div className="copy">
                <code>{result.res.link}</code>
                <button
                  className="btn"
                  type="button"
                  onClick={() => copy((result.res as { link: string }).link)}
                >
                  {copied ? t.members.copied : t.members.copy}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="scroll" style={{ marginTop: 20 }}>
        <table>
          <thead>
            <tr>
              <th>{t.members.name}</th>
              <th>{t.members.email}</th>
              <th>{t.members.role}</th>
              <th>{t.members.since}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((m) => {
              const self = m.userId === me?.user.id;
              return (
                <tr key={m.userId}>
                  <td>
                    <span className="badge">
                      <span className="av" style={{ background: avatarColor(m.userId) }}>
                        {initials(m.name)}
                      </span>
                      <span style={{ fontWeight: 500 }}>{m.name}</span>
                      {self && <span className="muted">{t.members.you}</span>}
                    </span>
                  </td>
                  <td className="muted">{m.email}</td>
                  <td>
                    {isAdmin ? (
                      <select
                        className="select"
                        value={m.role}
                        aria-label={t.members.role}
                        onChange={(e) =>
                          change.mutate({ userId: m.userId, role: e.target.value as WorkspaceRole })
                        }
                      >
                        {workspaceRoles.map((r) => (
                          <option key={r} value={r}>
                            {t.roles[r]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      t.roles[m.role]
                    )}
                  </td>
                  <td className="mono muted">{date(m.since)}</td>
                  <td style={{ textAlign: 'right' }}>
                    {(isAdmin || self) && (
                      <button
                        className="btn danger"
                        onClick={async () => {
                          const ok = await confirmAction(
                            self
                              ? {
                                  title: t.confirm.leave,
                                  text: t.confirm.leaveText,
                                  confirm: t.confirm.leaveBtn,
                                  danger: true,
                                }
                              : {
                                  title: t.confirm.member(m.name),
                                  text: t.confirm.memberText,
                                  confirm: t.confirm.remove,
                                  danger: true,
                                },
                          );
                          if (ok) remove.mutate(m.userId);
                        }}
                      >
                        {self ? t.members.leave : t.members.remove}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {isAdmin && (pending.data?.length ?? 0) > 0 && (
        <>
          <h2 className="h2">{t.members.pending}</h2>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>{t.members.email}</th>
                  <th>{t.members.role}</th>
                  <th>{t.members.validUntil}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pending.data!.map((p) => (
                  <tr key={p.id}>
                    <td>{p.email}</td>
                    <td>{t.roles[p.role]}</td>
                    <td className="mono muted">{date(p.expiresAt)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn" onClick={() => revoke.mutate(p.id)}>
                        {t.members.revoke}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
