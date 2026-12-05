import { Copy } from 'lucide-react';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { t } from '../i18n';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import { Dialog } from './Dialog';

/** Kalender-Abo (iCal) für Outlook: Link erzeugen, kopieren, beenden. */
export function FeedDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['calendar-feed'],
    queryFn: () => api<{ active: boolean; since: string | null }>('/api/calendar-feed'),
  });
  const [url, setUrl] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['calendar-feed'] });
  const create = useMutation({
    mutationFn: () => api<{ url: string }>('/api/calendar-feed', { method: 'POST' }),
    onSuccess: (r) => setUrl(r.url),
    onError: (e: Error) => toast(e.message),
    onSettled: refresh,
  });
  const stop = useMutation({
    mutationFn: () => api('/api/calendar-feed', { method: 'DELETE' }),
    onSuccess: () => {
      setUrl('');
      toast(t.calendar.feedStopped, undefined, 3000);
    },
    onSettled: refresh,
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast(t.calendar.feedCopied, undefined, 2000);
    } catch {
      /* Feld ist markierbar */
    }
  };

  return (
    <Dialog
      title={t.calendar.subscribe}
      onClose={onClose}
      foot={
        <>
          {data?.active && (
            <button className="btn ghost sm danger cal-del" onClick={() => stop.mutate()}>
              {t.calendar.feedStop}
            </button>
          )}
          <button className="btn ghost sm" onClick={onClose}>
            {t.calendar.cancel}
          </button>
          {!url && (
            <button
              className="btn primary sm"
              onClick={() => create.mutate()}
              disabled={create.isPending}
            >
              {data?.active ? t.calendar.feedNew : t.calendar.feedCreate}
            </button>
          )}
        </>
      }
    >
      <p className="feed-intro">{t.calendar.feedIntro}</p>
      {url ? (
        <>
          <div className="feed-url">
            <input
              className="input"
              readOnly
              value={url}
              onFocus={(e) => e.target.select()}
              aria-label="Link"
            />
            <button className="btn sm" onClick={copy}>
              <Copy />
              {t.calendar.feedCopy}
            </button>
          </div>
          <ol className="feed-steps">
            {t.calendar.feedSteps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <p className="note">{t.calendar.feedSecret}</p>
        </>
      ) : (
        data?.active && <p className="note">{t.calendar.feedActive}</p>
      )}
    </Dialog>
  );
}
