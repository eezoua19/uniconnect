import { fmtSize } from '../../lib/api';
import { I } from '../../components/icons';
import type { OutItem } from './useOutbox';

/** Aperçu des fichiers avant l'envoi : on voit ce qui part, on retire ce qu'on ne veut pas, on suit la progression et on peut annuler. */
export function Outbox({ items, busy, onRemove, onClear, onSend }: { items: OutItem[]; busy: boolean; onRemove: (key: string) => void; onClear: () => void; onSend: () => void }) {
  if (!items.length) return null;
  const waiting = items.filter((i) => i.state !== 'sending').length;
  return (
    <div className="outbox" role="group" aria-label={`Fichiers à envoyer : ${items.length}`}>
      <ul className="outbox-list">
        {items.map((it) => {
          const pct = Math.round(it.progress * 100);
          return (
            <li key={it.key} className={`outbox-item is-${it.state}`}>
              {it.url ? <img src={it.url} alt="" className="outbox-thumb" /> : <span className="outbox-thumb outbox-ext" aria-hidden="true">{(it.file.name.split('.').pop() ?? '').slice(0, 4).toUpperCase() || <I.file size={16} />}</span>}
              <span className="outbox-info">
                <strong title={it.file.name}>{it.file.name}</strong>
                <small>{it.state === 'error' ? <span className="outbox-err" role="alert">{it.error}</span> : it.state === 'sending' ? `Envoi… ${pct} %` : fmtSize(it.file.size)}</small>
                {it.state === 'sending' && <span className="outbox-bar" role="progressbar" aria-label={`Envoi de ${it.file.name}`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /></span>}
              </span>
              <button type="button" className="chat-round ghost outbox-x" onClick={() => onRemove(it.key)} aria-label={it.state === 'sending' ? `Annuler l’envoi de ${it.file.name}` : `Retirer ${it.file.name}`}><I.x size={16} /></button>
            </li>
          );
        })}
      </ul>
      <div className="outbox-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>{busy ? 'Tout annuler' : 'Vider'}</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={onSend} disabled={busy || !waiting}>{items.some((i) => i.state === 'error') ? 'Réessayer' : `Envoyer${items.length > 1 ? ` (${items.length})` : ''}`}</button>
      </div>
    </div>
  );
}
