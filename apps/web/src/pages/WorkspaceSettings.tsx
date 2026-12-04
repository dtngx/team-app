import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { useMe } from '../lib/queries';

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
    </div>
  );
}
