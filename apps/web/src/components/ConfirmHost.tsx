import { useEffect, useRef } from 'react';
import { t } from '../i18n';
import { settleConfirm, useConfirm } from '../lib/confirm';
import { Dialog } from './Dialog';

/** Zeigt die offene Rückfrage aus confirmAction(). Fokus liegt auf „Abbrechen“. */
export function ConfirmHost() {
  const req = useConfirm();
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (req) cancelRef.current?.focus();
  }, [req]);
  if (!req) return null;
  return (
    <Dialog
      title={req.title}
      className="confirm-dialog"
      onClose={() => settleConfirm(false)}
      foot={
        <>
          <button ref={cancelRef} className="btn" onClick={() => settleConfirm(false)}>
            {t.confirm.cancel}
          </button>
          <button
            className={`btn ${req.danger ? 'danger solid' : 'primary'}`}
            onClick={() => settleConfirm(true)}
          >
            {req.confirm}
          </button>
        </>
      }
    >
      <p>{req.text}</p>
    </Dialog>
  );
}
