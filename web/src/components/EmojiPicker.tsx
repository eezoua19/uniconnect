import { useEffect, useMemo, useState } from 'react';
import { loadEmojis, recentEmojis, rememberEmoji, type EmojiCategory } from '../lib/emoji';

/** Sélecteur d'emojis complet, adapté à l'appareil : seuls les emojis que le système sait dessiner sont proposés. */
export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [cats, setCats] = useState<EmojiCategory[] | null>(null);
  const [tab, setTab] = useState('recent');
  const [recent, setRecent] = useState<string[]>(recentEmojis);
  useEffect(() => { const t = window.setTimeout(() => { const c = loadEmojis(); setCats(c); if (!recentEmojis().length) setTab(c[0]?.id ?? 'recent'); }, 0); return () => window.clearTimeout(t); }, []);
  const tabs = useMemo(() => [{ id: 'recent', label: 'Récents', icon: '🕘', items: recent }, ...(cats ?? [])], [cats, recent]);
  const cur = tabs.find((t) => t.id === tab) ?? tabs[0];
  const pick = (e: string) => { rememberEmoji(e); setRecent(recentEmojis()); onPick(e); };
  return (
    <div className="emoji-panel emoji-full" role="group" aria-label="Émojis">
      <div className="emoji-tabs" role="tablist" aria-label="Catégories d’émojis">
        {tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={t.id === cur.id} aria-label={t.label} title={t.label} className={t.id === cur.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.icon}</button>)}
      </div>
      {!cats ? <p className="small muted" style={{ padding: 8 }}>Chargement…</p> : (
        <div className="emoji-grid" role="tabpanel" aria-label={cur.label}>
          {cur.items.length === 0 && <p className="small muted" style={{ padding: 8, gridColumn: '1 / -1' }}>Vos émojis récents apparaîtront ici.</p>}
          {cur.items.map((e) => <button key={e} type="button" aria-label={e} onClick={() => pick(e)}>{e}</button>)}
        </div>)}
    </div>
  );
}
