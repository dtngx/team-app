import type { OutlookMeDto } from '@team-app/shared';
import { Copy, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { t } from '../i18n';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import { Dialog } from './Dialog';
import { copyText } from '../lib/polyfills';

const when = (iso: string) =>
  new Date(iso).toLocaleString('de-DE', {
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }) + ' Uhr';

/** Eigener Zweiwege-Abgleich, wenn das Büro mit Microsoft 365 verbunden ist. */
function SyncSection({ box }: { box: NonNullable<OutlookMeDto['mailbox']> }) {
  const qc = useQueryClient();
  const done = (r: OutlookMeDto) => {
    qc.setQueryData(['outlook-me'], r);
    void qc.invalidateQueries({ queryKey: ['calendar'] });
  };
  const sync = useMutation({
    mutationFn: () => api<OutlookMeDto>('/api/me/outlook/sync', { method: 'POST' }),
    onSuccess: done,
    onError: (e: Error) => toast(e.message),
  });
  const pause = useMutation({
    mutationFn: (paused: boolean) =>
      api<OutlookMeDto>('/api/me/outlook', { method: 'PATCH', body: { paused } }),
    onSuccess: done,
    onError: (e: Error) => toast(e.message),
  });
  return (
    <section className="sync">
      <h3 className="sync-h">
        <span className={`sync-dot ${box.paused ? 'off' : box.error ? 'err' : 'on'}`} />
        {t.calendar.syncTitle}
      </h3>
      <p className="feed-intro">
        {box.paused ? t.calendar.syncPausedText : t.calendar.syncOn(box.address)}
      </p>
      {!box.paused && <p className="note">{t.calendar.syncPrivate}</p>}
      {box.error && <p className="error">{box.error}</p>}
      <div className="sync-bar">
        <span className="sync-last">
          {box.lastSyncAt ? t.calendar.syncLast(when(box.lastSyncAt)) : t.calendar.syncNever}
        </span>
        <button
          className="btn ghost sm"
          onClick={() => pause.mutate(!box.paused)}
          disabled={pause.isPending}
        >
          {box.paused ? t.calendar.syncResume : t.calendar.syncPause}
        </button>
        {!box.paused && (
          <button className="btn sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
            <RefreshCw className={sync.isPending ? 'spin' : undefined} />
            {t.calendar.syncNow}
          </button>
        )}
      </div>
    </section>
  );
}

/** Outlook: eigener Abgleich (falls verbunden) und Kalender-Abo (iCal). */
export function FeedDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const { data: sync } = useQuery({
    queryKey: ['outlook-me'],
    queryFn: () => api<OutlookMeDto>('/api/me/outlook'),
  });
  const box = sync?.mailbox;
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
      await copyText(url);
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
      {box && <SyncSection box={box} />}
      {box && <h3 className="sync-h">{t.calendar.feedTitle}</h3>}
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
