import type { OutlookWorkspaceDto } from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useParams } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { useMe } from '../lib/queries';
import { toast } from '../lib/toast';

export function WorkspaceSettingsPage() {
  const { id } = useParams({ from: '/app/w/$id/einstellungen' });
  const { data: me } = useMe();
  const qc = useQueryClient();
  const ws = me?.workspaces.find((w) => w.id === id);
  const [name, setName] = useState(ws?.name ?? '');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  useEffect(() => setName(ws?.name ?? ''), [ws?.name]);

  const save = useMutation({
    mutationFn: () => api(`/api/workspaces/${id}`, { method: 'PATCH', body: { name } }),
    onSuccess: async () => {
      setMsg(t.wsSettings.saved);
      await qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (e) => setError(errorText(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setMsg('');
    setError('');
    save.mutate();
  };

  return (
    <div className="wrap" style={{ maxWidth: 560 }}>
      <h1 className="h1">{t.wsSettings.title}</h1>
      <p className="sub">{ws ? `${ws.name} · ${t.kinds[ws.kind]}` : ''}</p>
      <form onSubmit={submit} style={{ marginTop: 20 }}>
        <div className="field">
          <label htmlFor="ws-name">{t.wsSettings.name}</label>
          <input
            id="ws-name"
            className="input"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button className="btn primary" disabled={save.isPending}>
          {t.wsSettings.save}
        </button>
        {msg && (
          <p className="note" style={{ marginTop: 8 }}>
            {msg}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>
      {ws?.kind === 'partei' && ws.role === 'admin' && <OutlookSection wsId={id} />}
    </div>
  );
}

const date = (iso: string) => new Date(iso).toLocaleDateString('de-DE');
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Outlook-Abgleich des Büros: verbinden, Status je Person, trennen. */
function OutlookSection({ wsId }: { wsId: string }) {
  const key = ['outlook-ws', wsId];
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api<OutlookWorkspaceDto>(`/api/workspaces/${wsId}/outlook`),
  });

  // Rückmeldung nach der Zustimmung bei Microsoft (?outlook=…).
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('outlook');
    if (!result) return;
    toast(
      t.wsSettings.outlookResult[result] ?? t.wsSettings.outlookResult.fehler!,
      undefined,
      5000,
    );
    url.searchParams.delete('outlook');
    window.history.replaceState(null, '', url);
  }, []);

  const connect = useMutation({
    mutationFn: () =>
      api<{ url: string }>(`/api/workspaces/${wsId}/outlook/connect`, { method: 'POST' }),
    onSuccess: (r) => window.location.assign(r.url),
    onError: (e) => toast(errorText(e)),
  });
  const sync = useMutation({
    mutationFn: () =>
      api<OutlookWorkspaceDto>(`/api/workspaces/${wsId}/outlook/sync`, { method: 'POST' }),
    onSuccess: (r) => qc.setQueryData(key, r),
    onError: (e) => toast(errorText(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => api(`/api/workspaces/${wsId}/outlook`, { method: 'DELETE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  if (!data) return null;
  const conn = data.connection;
  const tone = {
    ok: 'var(--green)',
    paused: 'var(--c4)',
    error: 'var(--red)',
    missing: 'var(--c4)',
  };

  return (
    <section className="ol">
      <h2 className="ol-h">{t.wsSettings.outlook}</h2>
      <p className="ol-intro">{t.wsSettings.outlookIntro}</p>
      {!data.enabled ? (
        <p className="note">{t.wsSettings.outlookOff}</p>
      ) : !conn ? (
        <button
          className="btn primary"
          onClick={() => connect.mutate()}
          disabled={connect.isPending}
        >
          {t.wsSettings.outlookConnect}
        </button>
      ) : (
        <>
          <div className="ol-conn">
            <span className="dot" style={{ background: 'var(--green)' }} />
            <div>
              <b>{t.wsSettings.outlookSince(date(conn.since), conn.by)}</b>
              <small title={conn.tenantId}>{conn.tenantId}</small>
            </div>
            <button className="btn sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
              <RefreshCw className={sync.isPending ? 'spin' : undefined} />
              {t.wsSettings.outlookSync}
            </button>
          </div>
          <div className="ol-people" aria-label={t.wsSettings.outlookPeople}>
            {data.people.map((p) => (
              <div className="ol-person" key={p.id}>
                <span>{p.name}</span>
                <span className="st">
                  <span className="dot" style={{ background: tone[p.status] }} />
                  {t.wsSettings.outlookStatus[p.status]}
                  {p.status === 'ok' && p.lastSyncAt && ` · ${time(p.lastSyncAt)}`}
                </span>
                <span className="em">{p.email}</span>
                {p.error && <span className="err-text">{p.error}</span>}
              </div>
            ))}
          </div>
          {data.people.some((p) => p.status === 'missing') && (
            <p className="note" style={{ marginTop: 8 }}>
              {t.wsSettings.outlookMissingHint}
            </p>
          )}
          <div className="ol-foot">
            <p className="note">{t.wsSettings.outlookDisconnectHint}</p>
            <button
              className="btn ghost sm danger"
              onClick={() => disconnect.mutate()}
              disabled={disconnect.isPending}
            >
              {t.wsSettings.outlookDisconnect}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
