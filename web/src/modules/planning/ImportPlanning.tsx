import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, fmtDateTime } from '../../lib/api';
import { Badge, Button, FilePicker, Modal, errMsg, useToast } from '../../components/ui';

const MODEL = 'date;debut;fin;type;matiere;enseignant;salle;groupe;filiere;niveau;note\n2026-01-12;08:00;10:00;CM;ALGO;prenom.nom@universite.ci;AMPHI-A;SIL-L2 A;;;\n12/01/2026;10:15;12:15;TD;Algorithmique;prenom.nom@universite.ci;LAB-INFO1;SIL-L2 A;SIL;L2;Apporter son ordinateur\n';

/** Les fichiers enregistrés par Excel sous Windows sont souvent en Windows-1252 : on essaie UTF-8, sinon on bascule. */
async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

export function ImportPlanning({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [csv, setCsv] = useState(''); const [name, setName] = useState('');
  const [res, setRes] = useState<any>(null); const [err, setErr] = useState('');
  const check = useMutation({ mutationFn: () => api.post('/planning/import', { csv, dry_run: true }), onSuccess: (r) => { setRes(r); setErr(''); }, onError: (e) => { setRes(null); setErr(errMsg(e)); } });
  const write = useMutation({
    mutationFn: () => api.post('/planning/import', { csv, dry_run: false }),
    onSuccess: (r) => { toast(r.written ? `${r.written} créneau${r.written > 1 ? 'x' : ''} importé${r.written > 1 ? 's' : ''}` : 'Rien à ajouter : ces créneaux existent déjà', 'success'); qc.invalidateQueries({ queryKey: ['planning'] }); onClose(); },
    onError: (e) => setErr(errMsg(e)),
  });
  function pick(f: File | null) {
    if (!f) return;
    setName(f.name); setRes(null); setErr('');
    void readText(f).then(setCsv);
  }
  function downloadModel() {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + MODEL], { type: 'text/csv;charset=utf-8' })); a.download = 'modele-emploi-du-temps.csv'; a.click(); URL.revokeObjectURL(a.href);
  }
  const ok = res && res.errors.length === 0 && (res.creatable > 0 || res.skippedExisting > 0);
  return (
    <Modal title="Importer un emploi du temps (CSV)" wide onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button>
        <Button loading={check.isPending} disabled={!csv} onClick={() => check.mutate()}>Vérifier le fichier</Button>
        <Button variant="primary" loading={write.isPending} disabled={!ok} onClick={() => write.mutate()}>{res?.creatable ? `Importer ${res.creatable} créneau${res.creatable > 1 ? 'x' : ''}` : 'Importer'}</Button></>}>
      <div className="stack">
        <p className="small muted">Une ligne par créneau, colonnes : <code>date, debut, fin, type (CM/TD/TP/EXAMEN), matiere, enseignant (e-mail), salle, groupe</code> (+ <code>filiere, niveau, note</code> si besoin). Heures d’Abidjan. Le fichier est <strong>vérifié d’abord</strong> : rien n’est enregistré tant qu’une ligne comporte une erreur, et un fichier déjà importé ne crée aucun doublon.</p>
        <div className="row wrap"><FilePicker onPick={pick} accept=".csv,text/csv,text/plain" label="Choisir un fichier CSV" /><Button variant="ghost" size="sm" onClick={downloadModel}>Télécharger un modèle</Button>{name && <span className="small muted">{name} · {csv.split('\n').filter(Boolean).length - 1} ligne(s)</span>}</div>
        {err && <div className="alert error" role="alert">{err}</div>}
        {res && (
          <div className="stack" role="region" aria-label="Résultat de la vérification">
            <div className="row wrap">
              <Badge kind={res.errors.length ? 'danger' : 'success'} dot>{res.errors.length ? `${res.errors.length} ligne(s) à corriger` : 'Aucune erreur'}</Badge>
              <Badge kind="accent">{res.creatable} à créer</Badge>
              {res.skippedExisting > 0 && <Badge>{res.skippedExisting} déjà présent(s), ignoré(s)</Badge>}
              {res.warnings.length > 0 && <Badge kind="warning">{res.warnings.length} avertissement(s)</Badge>}
            </div>
            {res.errors.length > 0 && (
              <div className="table-wrap"><table className="table"><thead><tr><th>Ligne</th><th>À corriger</th></tr></thead>
                <tbody>{res.errors.slice(0, 60).map((e: any) => <tr key={e.line}><td><strong>{e.line}</strong></td><td>{e.messages.join(' · ')}</td></tr>)}</tbody></table>
                {res.errors.length > 60 && <div className="small muted" style={{ padding: 8 }}>… et {res.errors.length - 60} autre(s) ligne(s).</div>}</div>
            )}
            {res.warnings.length > 0 && <ul className="small">{res.warnings.slice(0, 8).map((w: any) => <li key={w.line}>Ligne {w.line} : {w.message}</li>)}</ul>}
            {res.preview.length > 0 && (
              <details open={res.errors.length === 0}><summary className="small"><strong>Aperçu</strong> (les {res.preview.length} premiers créneaux valides)</summary>
                <div className="table-wrap"><table className="table"><thead><tr><th>Ligne</th><th>Créneau</th><th>Groupe</th><th>Salle</th><th>Quand</th></tr></thead>
                  <tbody>{res.preview.map((p: any) => <tr key={p.line}><td>{p.line}</td><td>{p.label}</td><td>{p.group}</td><td>{p.room}</td><td>{fmtDateTime(p.starts_at)}</td></tr>)}</tbody></table></div>
              </details>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
