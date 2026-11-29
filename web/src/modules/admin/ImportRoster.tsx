import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Badge, Button, FilePicker, Modal, errMsg, useToast } from '../../components/ui';

const MODEL = 'matricule;filiere;niveau;groupe\nM0001;SIL;L2;SIL-L2 A\nM0002;Systèmes Informatiques et Logiciels;Licence 3;\n';

async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

/** Rattache en masse des étudiants déjà inscrits à leur filière, niveau et groupe. Vérification à blanc, puis écriture tout-ou-rien (mot de passe requis). */
export function ImportRoster({ run, onClose }: { run: (fn: () => Promise<any>, onOk?: (r: any) => void) => Promise<void>; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [csv, setCsv] = useState(''); const [name, setName] = useState('');
  const [res, setRes] = useState<any>(null); const [err, setErr] = useState('');
  const check = useMutation({ mutationFn: () => api.post('/admin/users/import-roster', { csv, dry_run: true }), onSuccess: (r) => { setRes(r); setErr(''); }, onError: (e) => { setRes(null); setErr(errMsg(e)); } });
  const [writing, setWriting] = useState(false);
  async function commit() {
    setWriting(true); setErr('');
    try {
      await run(() => api.post('/admin/users/import-roster', { csv, dry_run: false }), (r) => {
        toast(`${r.written} étudiant${r.written > 1 ? 's' : ''} rattaché${r.written > 1 ? 's' : ''}`, 'success');
        qc.invalidateQueries({ queryKey: ['admin-users'] }); onClose();
      });
    } catch (e) { setErr(errMsg(e)); } finally { setWriting(false); }
  }
  function pick(f: File | null) { if (!f) return; setName(f.name); setRes(null); setErr(''); void readText(f).then(setCsv); }
  function downloadModel() {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + MODEL], { type: 'text/csv;charset=utf-8' })); a.download = 'modele-inscriptions.csv'; a.click(); URL.revokeObjectURL(a.href);
  }
  const ok = res && res.errors.length === 0 && res.updatable > 0;
  return (
    <Modal title="Importer les inscriptions (CSV)" wide onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button>
        <Button loading={check.isPending} disabled={!csv} onClick={() => check.mutate()}>Vérifier le fichier</Button>
        <Button variant="primary" loading={writing} disabled={!ok} onClick={commit}>{res?.updatable ? `Rattacher ${res.updatable} étudiant${res.updatable > 1 ? 's' : ''}` : 'Rattacher'}</Button></>}>
      <div className="stack">
        <p className="small muted">Colonnes : <code>matricule</code> (ou <code>email</code>), <code>filiere</code>, <code>niveau</code>, <code>groupe</code> (facultatif). Les étudiants doivent <strong>déjà avoir un compte</strong> ; ce fichier ne crée personne. Vérification d’abord, aucune modification tant qu’une ligne est fausse, mot de passe demandé à l’écriture.</p>
        <div className="row wrap"><FilePicker onPick={pick} accept=".csv,text/csv,text/plain" label="Choisir un fichier CSV" /><Button variant="ghost" size="sm" onClick={downloadModel}>Télécharger un modèle</Button>{name && <span className="small muted">{name} · {Math.max(0, csv.split('\n').filter(Boolean).length - 1)} ligne(s)</span>}</div>
        {err && <div className="alert error" role="alert">{err}</div>}
        {res && (
          <div className="stack" role="region" aria-label="Résultat de la vérification">
            <div className="row wrap">
              <Badge kind={res.errors.length ? 'danger' : 'success'} dot>{res.errors.length ? `${res.errors.length} ligne(s) à corriger` : 'Aucune erreur'}</Badge>
              <Badge kind="accent">{res.updatable} à modifier</Badge>
              {res.unchanged > 0 && <Badge>{res.unchanged} déjà à jour</Badge>}
            </div>
            {res.errors.length > 0 && (
              <div className="table-wrap"><table className="table"><thead><tr><th>Ligne</th><th>À corriger</th></tr></thead>
                <tbody>{res.errors.slice(0, 60).map((e: any) => <tr key={e.line}><td><strong>{e.line}</strong></td><td>{e.messages.join(' · ')}</td></tr>)}</tbody></table>
                {res.errors.length > 60 && <div className="small muted" style={{ padding: 8 }}>… et {res.errors.length - 60} autre(s) ligne(s).</div>}</div>
            )}
            {res.preview.length > 0 && (
              <details open={res.errors.length === 0}><summary className="small"><strong>Aperçu</strong> (les {res.preview.length} premiers changements)</summary>
                <div className="table-wrap"><table className="table"><thead><tr><th>Ligne</th><th>Étudiant</th><th>Avant</th><th>Après</th></tr></thead>
                  <tbody>{res.preview.map((p: any) => <tr key={p.line}><td>{p.line}</td><td>{p.who}</td><td>{p.from}</td><td>{p.to}</td></tr>)}</tbody></table></div>
              </details>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
