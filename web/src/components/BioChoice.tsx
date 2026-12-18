import { useState } from 'react';
import { getBioKind, setBioKind, type BioKind } from '../lib/passkey';

/** Choix de l'étudiant : se connecter avec son visage (Face ID…) ou son empreinte. */
export function BioChoice({ onChange }: { onChange?: (k: BioKind) => void }) {
  const [kind, setKind] = useState<BioKind>(getBioKind);
  const pick = (k: BioKind) => { setKind(k); setBioKind(k); onChange?.(k); };
  const opts: { k: BioKind; label: string }[] = [{ k: 'face', label: 'Mon visage (Face ID…)' }, { k: 'finger', label: 'Mon empreinte digitale' }];
  return (
    <div role="radiogroup" aria-label="Je veux me connecter avec" className="row wrap">
      {opts.map((o) => <button key={o.k} type="button" role="radio" aria-checked={kind === o.k} className={`chip-filter ${kind === o.k ? 'on' : ''}`} onClick={() => pick(o.k)}>{o.label}</button>)}
    </div>
  );
}
