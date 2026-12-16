import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, ErrorBox, Field, ListSkeleton, Modal, PageHead, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

const KIND: Record<string, { label: string; color: string }> = {
  academique: { label: 'Enseignement', color: 'var(--accent-600)' }, amphi: { label: 'Amphithéâtre', color: 'var(--navy-600)' },
  bibliotheque: { label: 'Bibliothèque', color: '#7A5AA6' }, restauration: { label: 'Restauration', color: 'var(--warning-500)' },
  administration: { label: 'Administration', color: 'var(--navy-500)' }, sanitaire: { label: 'Sanitaires', color: '#5B8DB8' },
  sport: { label: 'Sport', color: 'var(--success-500)' }, service: { label: 'Service', color: '#B5651D' }, residence: { label: 'Résidence', color: '#8A8F98' },
};

export function CampusMapPage() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const map = useQuery({ queryKey: ['map'], queryFn: () => api.get('/map') });
  const [selected, setSelected] = useState<number | null>(params.get('lieu') ? Number(params.get('lieu')) : null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<any | 'new' | null>(null);
  const [managing, setManaging] = useState(false);
  const [reporting, setReporting] = useState(false);
  // Carte : Google Maps intégré. Un lieu avec coordonnées GPS est centré précisément ; sinon on cherche son nom près du campus.
  const mapQuery = (b: any | undefined) => (b ? (b.lat != null && b.lng != null ? `${b.lat},${b.lng}` : `${b.name}, ${d?.plan.google}`) : d?.plan.google ?? '');

  const d = map.data;
  const buildings: any[] = d?.buildings ?? [];
  const sel = buildings.find((b) => b.id === selected);
  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    return buildings.filter((b) => (!filter || b.kind === filter) && (!t || b.name.toLowerCase().includes(t) || b.code.toLowerCase().includes(t) || d.locations.some((l: any) => l.building_id === b.id && l.name.toLowerCase().includes(t))));
  }, [buildings, q, filter, d]);

  if (map.isLoading) return <ListSkeleton />;
  if (map.error) return <ErrorBox error={map.error} />;
  const { plan } = d;

  return (
    <div className="stack" style={{ ['--gap' as any]: '18px' }}>
      <PageHead eyebrow="UniMap" title="Carte du campus" subtitle={plan.name}
        actions={can('map.manage') && <><Button onClick={() => setManaging(true)}><I.link size={16} /> Points d’intérêt</Button><Button variant="primary" onClick={() => setEditing('new')}><I.plus /> Ajouter un bâtiment</Button></>} />
      <p className="small muted" style={{ marginTop: -6 }}>Choisissez un lieu pour le voir sur la carte, puis « Itinéraire » pour vous y rendre à pied avec Google Maps.</p>
      <div className="map-layout">
        <aside className="card stack" style={{ ['--gap' as any]: '12px', alignSelf: 'start' }}>
          <input className="input" placeholder="Rechercher un lieu, une salle…" aria-label="Rechercher un lieu" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="select" aria-label="Type de lieu" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">Tous les types</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
          <div className="stack" style={{ ['--gap' as any]: 0, maxHeight: 360, overflowY: 'auto' }}>
            {results.map((b) => <button key={b.id} className={`chat-item ${b.id === selected ? 'active' : ''}`} onClick={() => setSelected(b.id)}><span style={{ width: 10, height: 10, borderRadius: 3, background: KIND[b.kind]?.color }} /><div className="grow" style={{ textAlign: 'left' }}><strong>{b.name}</strong><div className="small muted">{KIND[b.kind]?.label}</div></div></button>)}
            {results.length === 0 && <p className="muted small" style={{ padding: 8 }}>Aucun lieu trouvé.</p>}
          </div>
          {sel && (
            <div className="panel-tinted stack" style={{ ['--gap' as any]: '8px' }}>
              <div className="row spread"><h4>{sel.name}</h4>{sel.verified ? <Badge kind="success">Vérifié</Badge> : <Badge kind="warning">À vérifier</Badge>}</div>
              <Badge>{KIND[sel.kind]?.label}</Badge>
              {sel.description && <p className="small">{sel.description}</p>}
              {d.locations.filter((l: any) => l.building_id === sel.id).map((l: any) => <div key={l.id} className="small"><I.pin size={13} style={{ verticalAlign: -2 }} /> {l.name}{l.floor ? ` — ${l.floor}` : ''}</div>)}
              <a className="btn btn-primary btn-sm" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(mapQuery(sel))}&travelmode=walking`}><I.map size={15} /> Itinéraire dans Google Maps</a>
              {(sel.lat == null || sel.lng == null) && <p className="small faint">Position GPS non encore saisie : la carte cherche ce lieu par son nom.</p>}
              <div className="row wrap">{can('map.manage') && <Button size="sm" onClick={() => setEditing(sel)}>Modifier</Button>}<Button size="sm" variant="ghost" onClick={() => setReporting(true)}>Signaler une erreur</Button></div>
            </div>)}
        </aside>
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <iframe className="gmap" title={sel ? `Carte Google Maps : ${sel.name}` : 'Carte Google Maps du campus'} loading="lazy" referrerPolicy="no-referrer-when-downgrade"
            src={`https://maps.google.com/maps?q=${encodeURIComponent(mapQuery(sel))}&z=${sel?.lat != null ? 19 : 17}&hl=fr&output=embed`} />
        </div>
      </div>
      {editing && <BuildingForm b={editing === 'new' ? null : editing} plan={plan} onClose={() => setEditing(null)} />}
      {managing && <PlanManager data={d} onClose={() => setManaging(false)} />}
      {reporting && sel && <ReportModal b={sel} onClose={() => setReporting(false)} />}
    </div>
  );
}

function ReportModal({ b, onClose }: { b: any; onClose: () => void }) {
  const toast = useToast(); const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => api.post(`/map/buildings/${b.id}/report`, { reason }), onSuccess: () => { toast('Merci, l’administration a été prévenue', 'success'); onClose(); }, onError: (e) => toast(errMsg(e), 'error') });
  return <Modal title={`Signaler une erreur — ${b.name}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={reason.trim().length < 5} onClick={() => m.mutate()}>Envoyer</Button></>}><Field label="Qu’est-ce qui est incorrect ?">{(id) => <textarea id={id} className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field></Modal>;
}

function BuildingForm({ b, plan, onClose }: { b: any | null; plan: any; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ code: b?.code ?? '', name: b?.name ?? '', kind: b?.kind ?? 'academique', description: b?.description ?? '', x: b?.x ?? 100, y: b?.y ?? 100, w: b?.w ?? 140, h: b?.h ?? 100, lat: b?.lat ?? '', lng: b?.lng ?? '', verified: !!b?.verified });
  const m = useMutation({
    mutationFn: () => { const body = { ...f, x: +f.x, y: +f.y, w: +f.w, h: +f.h, lat: f.lat === '' ? null : +f.lat, lng: f.lng === '' ? null : +f.lng }; return b ? api.patch(`/map/buildings/${b.id}`, body) : api.post('/map/buildings', body); },
    onSuccess: () => { toast('Plan mis à jour', 'success'); qc.invalidateQueries({ queryKey: ['map'] }); onClose(); }, onError: (e) => toast(errMsg(e), 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/map/buildings/${b.id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['map'] }); onClose(); } });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={b ? `Modifier ${b.name}` : 'Nouveau bâtiment'} onClose={onClose} footer={<>{b && <Button variant="ghost" onClick={() => confirm('Supprimer ce bâtiment ?') && del.mutate()}>Supprimer</Button>}<span className="grow" /><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} disabled={!f.code || !f.name} onClick={() => m.mutate()}>Enregistrer</Button></>}>
      <div className="stack">
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Code" value={f.code} onChange={set('code')} /><Field label="Type">{(id) => <select id={id} className="select" value={f.kind} onChange={set('kind')}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>}</Field></div>
        <TextField label="Nom" value={f.name} onChange={set('name')} />
        <Field label="Description">{(id) => <textarea id={id} className="textarea" value={f.description} onChange={set('description')} />}</Field>
        <div className="eyebrow">Position sur Google Maps (clic droit sur le lieu dans Google Maps → copier les coordonnées)</div>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Latitude GPS (facultatif)" type="number" step="any" value={f.lat} onChange={set('lat')} /><TextField label="Longitude GPS (facultatif)" type="number" step="any" value={f.lng} onChange={set('lng')} /></div>
        <label className="check"><input type="checkbox" checked={f.verified} onChange={(e) => setF({ ...f, verified: e.target.checked })} /> Position vérifiée sur le terrain</label>
      </div>
    </Modal>
  );
}

const POI_KINDS = ['Salle', 'Amphithéâtre', 'Toilettes', 'Accueil', 'Distributeur', 'Parking', 'Point de rencontre', 'Autre'];

/** Administration : points d'intérêt et salles rattachés aux bâtiments (la carte elle-même est Google Maps). */
function PlanManager({ data, onClose }: { data: any; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const buildings: any[] = data.buildings;
  const [poi, setPoi] = useState({ building: '', name: '', kind: POI_KINDS[0], floor: '', description: '' });
  const refresh = () => qc.invalidateQueries({ queryKey: ['map'] });
  const addPoi = useMutation({ mutationFn: () => api.post(`/map/buildings/${poi.building}/locations`, { name: poi.name, kind: poi.kind, floor: poi.floor, description: poi.description }), onSuccess: () => { toast('Point d’intérêt ajouté', 'success'); setPoi({ ...poi, name: '', floor: '', description: '' }); refresh(); }, onError: (e) => toast(errMsg(e), 'error') });
  const delPoi = useMutation({ mutationFn: (id: number) => api.del(`/map/locations/${id}`), onSuccess: refresh });
  return (
    <Modal title="Points d’intérêt et salles" wide onClose={onClose}>
      <div className="stack" style={{ ['--gap' as any]: '22px' }}>
        <section className="stack" style={{ ['--gap' as any]: '10px' }}>
          <h4>Points d’intérêt et salles</h4>
          <div className="grid cols-2" style={{ ['--gap' as any]: '10px' }}>
            <Field label="Bâtiment">{(id) => <select id={id} className="select" value={poi.building} onChange={(e) => setPoi({ ...poi, building: e.target.value })}><option value="">Choisir…</option>{buildings.map((b) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}</select>}</Field>
            <Field label="Type">{(id) => <select id={id} className="select" value={poi.kind} onChange={(e) => setPoi({ ...poi, kind: e.target.value })}>{POI_KINDS.map((k) => <option key={k}>{k}</option>)}</select>}</Field>
            <TextField label="Nom" value={poi.name} onChange={(e) => setPoi({ ...poi, name: e.target.value })} placeholder="Ex. Salle B-101" />
            <TextField label="Étage" value={poi.floor} onChange={(e) => setPoi({ ...poi, floor: e.target.value })} placeholder="Ex. RDC, 1er étage" />
          </div>
          <div><Button variant="primary" loading={addPoi.isPending} disabled={!poi.building || poi.name.trim().length < 2} onClick={() => addPoi.mutate()}>Ajouter</Button></div>
          <div className="divider-list">{data.locations.map((l: any) => <div key={l.id} className="list-row" style={{ padding: '8px 0' }}><div className="grow small"><strong>{l.name}</strong> <span className="faint">· {l.kind}{l.floor ? ` · ${l.floor}` : ''} · {buildings.find((b) => b.id === l.building_id)?.code}</span></div><Button size="sm" variant="ghost" icon aria-label={`Supprimer ${l.name}`} onClick={() => delPoi.mutate(l.id)}><I.trash size={14} /></Button></div>)}</div>
        </section>
      </div>
    </Modal>
  );
}
