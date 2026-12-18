import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fileUrl, fmtDate, fmtDateTime, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Empty, ErrorBox, Field, FilePicker, ListSkeleton, Modal, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { useSensitive } from '../admin/Admin';

// Marketplace : articles et services proposés par les étudiants. Le compte vendeur est activé par l'administration
// après vérification du paiement mobile money ; l'application n'encaisse rien elle-même.

const OPERATORS: Record<string, string> = { orange: 'Orange Money', mtn: 'MTN MoMo', moov: 'Moov Money', wave: 'Wave' };
const KIND: Record<string, string> = { product: 'Article', service: 'Service' };
const money = (n: number | null) => (n == null ? 'Prix à discuter' : `${n.toLocaleString('fr-FR')} FCFA`);

const useConfig = () => useQuery({ queryKey: ['market', 'config'], queryFn: () => api.get('/market/config') });

function Frame({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  const { can } = useAuth(); const nav = useNavigate(); const { pathname } = useLocation();
  const tab = pathname.endsWith('/vendre') ? 'sell' : pathname.endsWith('/admin') ? 'admin' : 'browse';
  const to = { browse: '/marketplace', sell: '/marketplace/vendre', admin: '/marketplace/admin' } as const;
  const items: { id: 'browse' | 'sell' | 'admin'; label: string }[] = [{ id: 'browse', label: 'Annonces' }, { id: 'sell', label: 'Vendre' }];
  if (can('market.manage')) items.push({ id: 'admin', label: 'Validation des vendeurs' });
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="Communauté" title="Marketplace" subtitle="Les articles et les services proposés par les étudiants du campus." actions={actions} />
      <Tabs value={tab} onChange={(t) => nav(to[t])} items={items} />
      {children}
    </div>
  );
}

function ListingCard({ l, children }: { l: any; children?: React.ReactNode }) {
  return (
    <article className="card market-card">
      <Link to={`/marketplace/${l.id}`} className="market-photo" aria-label={l.title}>
        {l.photo_file_id ? <img src={fileUrl(l.photo_file_id, true)} alt="" loading="lazy" /> : <I.shop size={34} />}
      </Link>
      <div className="row wrap" style={{ ['--gap' as any]: '6px' }}><Badge kind="accent">{KIND[l.kind]}</Badge><Badge>{l.category}</Badge></div>
      <h3><Link to={`/marketplace/${l.id}`}>{l.title}</Link></h3>
      <strong>{money(l.price)}</strong>
      <span className="small muted">{l.first_name} {l.last_name}</span>
      {children}
    </article>
  );
}

export function MarketPage() {
  const cfg = useConfig();
  const [q, setQ] = useState(''); const [kind, setKind] = useState(''); const [category, setCategory] = useState('');
  const list = useQuery({ queryKey: ['market', 'listings', q, kind, category], queryFn: () => api.get(`/market/listings${qs({ q, kind, category })}`) });
  return (
    <Frame>
      <div className="row wrap">
        <input className="input" style={{ flex: 2, minWidth: 180 }} placeholder="Rechercher un article ou un service…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" style={{ flex: 1, minWidth: 140 }} aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Articles et services</option><option value="product">Articles</option><option value="service">Services</option></select>
        <select className="select" style={{ flex: 1, minWidth: 140 }} aria-label="Catégorie" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Toutes les catégories</option>{(cfg.data?.categories ?? []).map((c: string) => <option key={c}>{c}</option>)}</select>
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : list.data.length === 0
        ? <Empty title="Aucune annonce pour le moment" icon={<I.shop size={36} />} action={<Link to="/marketplace/vendre" className="btn btn-primary">Proposer un article ou un service</Link>} />
        : <div className="market-grid">{list.data.map((l: any) => <ListingCard key={l.id} l={l} />)}</div>}
    </Frame>
  );
}

export function SellPage() {
  const cfg = useConfig(); const qc = useQueryClient(); const toast = useToast();
  const [editing, setEditing] = useState<any | 'new' | null>(null);
  const mine = useQuery({ queryKey: ['market', 'mine'], queryFn: () => api.get('/market/listings?mine=1') });
  const setStatus = useMutation({
    mutationFn: (v: { id: number; status: string }) => api.post(`/market/listings/${v.id}/status`, { status: v.status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['market'] }), onError: (e) => toast(errMsg(e), 'error'),
  });
  if (cfg.isLoading) return <Frame><ListSkeleton /></Frame>;
  if (cfg.error) return <Frame><ErrorBox error={cfg.error} /></Frame>;
  const c = cfg.data, me = c.me, active = me.status === 'active';
  if (!c.can_sell) return <Frame><div className="alert">La vente est réservée aux comptes étudiants. Vous pouvez consulter les annonces.</div></Frame>;
  return (
    <Frame actions={active && <Button variant="primary" onClick={() => setEditing('new')}><I.plus /> Nouvelle annonce</Button>}>
      {active && <div className="alert success">Compte vendeur activé{me.expires_at ? ` jusqu’au ${fmtDate(me.expires_at)}` : ''}.{me.pending ? ' Un renouvellement est en cours de vérification.' : ''}</div>}
      {me.status === 'pending' && <div className="alert warning">Votre paiement est en cours de vérification par l’administration.</div>}
      {me.status === 'rejected' && <div className="alert error">Paiement non validé{me.note ? ` : ${me.note}` : ''}. Vérifiez la référence et recommencez.</div>}
      {me.status === 'revoked' && <div className="alert error">Compte vendeur désactivé{me.note ? ` : ${me.note}` : ''}.</div>}
      {me.status === 'expired' && <div className="alert warning">Votre activation a expiré : vos annonces ne sont plus visibles.</div>}
      {!me.pending && <PaymentCard c={c} renew={active} />}
      {(mine.data?.length ?? 0) > 0 && <>
        <h2>Mes annonces</h2>
        <div className="market-grid">{mine.data.map((l: any) => (
          <ListingCard key={l.id} l={l}>
            {l.status === 'removed' ? <Badge kind="danger">Retirée par la modération</Badge> : <div className="row wrap">
              {l.status === 'sold' && <Badge kind="success">Vendu</Badge>}
              <Button size="sm" disabled={!active} onClick={() => setEditing(l)}>Modifier</Button>
              <Button size="sm" variant="ghost" onClick={() => setStatus.mutate({ id: l.id, status: l.status === 'active' ? 'sold' : 'active' })}>{l.status === 'active' ? (l.kind === 'product' ? 'Marquer vendu' : 'Mettre en pause') : 'Remettre en ligne'}</Button>
              <Button size="sm" variant="ghost" onClick={() => confirm('Retirer cette annonce ?') && setStatus.mutate({ id: l.id, status: 'archived' })}>Retirer</Button>
            </div>}
          </ListingCard>))}</div>
      </>}
      {editing && <ListingForm listing={editing === 'new' ? null : editing} categories={c.categories} onClose={() => setEditing(null)} />}
    </Frame>
  );
}

function PaymentCard({ c, renew }: { c: any; renew: boolean }) {
  const qc = useQueryClient(); const toast = useToast();
  const offered = Object.keys(OPERATORS).filter((o) => c.numbers[o]);
  const [f, setF] = useState({ operator: offered[0] ?? 'orange', phone: '', reference: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: () => api.post('/market/payments', f),
    onSuccess: () => { toast('Paiement déclaré : l’administration va le vérifier', 'success'); qc.invalidateQueries({ queryKey: ['market'] }); },
    onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); },
  });
  if (!c.configured) return <div className="alert warning">L’activation des comptes vendeurs n’est pas encore ouverte : l’administration n’a pas renseigné les frais et les numéros de paiement.</div>;
  return (
    <section className="card stack">
      <h2>{renew ? 'Renouveler mon activation' : 'Activer mon compte vendeur'}</h2>
      <p>Frais : <strong>{money(c.fee)}</strong>{c.duration_days ? ` pour ${c.duration_days} jours` : ' (une seule fois)'}.</p>
      <ol className="market-steps">
        <li>Envoyez {money(c.fee)} par mobile money sur l’un de ces numéros{c.payee ? ` (bénéficiaire : ${c.payee})` : ''} :
          <ul>{offered.map((o) => <li key={o}>{OPERATORS[o]} : <strong>{c.numbers[o]}</strong></li>)}</ul></li>
        <li>Recopiez ci-dessous la référence de la transaction reçue par SMS ou dans l’application.</li>
        <li>L’administration vérifie la réception, puis active votre compte.</li>
      </ol>
      {c.instructions && <div className="panel-tinted stack" style={{ ['--gap' as any]: '4px' }}><strong>Consignes de l’administration</strong>{c.instructions.split('\n').filter(Boolean).map((l: string, i: number) => <p key={i} className="small" style={{ margin: 0 }}>{l}</p>)}</div>}
      <div className="grid cols-3" style={{ ['--gap' as any]: '12px' }}>
        <Field label="Moyen de paiement">{(id) => <select id={id} className="select" value={f.operator} onChange={(e) => setF({ ...f, operator: e.target.value })}>{offered.map((o) => <option key={o} value={o}>{OPERATORS[o]}</option>)}</select>}</Field>
        <TextField label="Numéro qui a payé" inputMode="tel" placeholder="07 00 00 00 00" value={f.phone} error={err.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <TextField label="Référence de la transaction" value={f.reference} error={err.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
      </div>
      <p className="small muted">Une fausse référence peut entraîner le blocage du compte.</p>
      <div><Button variant="primary" loading={send.isPending} disabled={!f.phone || f.reference.trim().length < 5} onClick={() => { setErr({}); send.mutate(); }}>J’ai payé, envoyer la référence</Button></div>
    </section>
  );
}

function ListingForm({ listing, categories, onClose }: { listing: any | null; categories: string[]; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ kind: listing?.kind ?? 'product', title: listing?.title ?? '', description: listing?.description ?? '', category: listing?.category ?? categories[0], price: listing?.price ?? '' });
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<Record<string, string>>({});
  async function submit() {
    setBusy(true); setErr({});
    try {
      const up = photo ? await api.upload(photo, 'market') : null;
      const body = { ...f, ...(up ? { photo_file_id: up.id } : {}) };
      if (listing) await api.patch(`/market/listings/${listing.id}`, body); else await api.post('/market/listings', body);
      toast('Annonce enregistrée', 'success'); qc.invalidateQueries({ queryKey: ['market'] }); onClose();
    } catch (e: any) { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }
  return (
    <Modal title={listing ? 'Modifier l’annonce' : 'Nouvelle annonce'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" loading={busy} onClick={submit}>Publier</Button></>}>
      <div className="stack">
        <div className="segmented" role="group" aria-label="Type d’annonce" style={{ alignSelf: 'flex-start' }}><button aria-pressed={f.kind === 'product'} onClick={() => setF({ ...f, kind: 'product' })}>Article</button><button aria-pressed={f.kind === 'service'} onClick={() => setF({ ...f, kind: 'service' })}>Service</button></div>
        <TextField label="Titre" value={f.title} error={err.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <Field label="Description" error={err.description}>{(id) => <textarea id={id} className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <Field label="Catégorie">{(id) => <select id={id} className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{categories.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
          <TextField label="Prix en FCFA" type="number" min={0} hint="Laisser vide : à discuter" value={f.price} error={err.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
        </div>
        <FilePicker onPick={setPhoto} accept=".png,.jpg,.jpeg,.webp" label="Ajouter une photo" />
      </div>
    </Modal>
  );
}

export function ListingPage() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['market', 'listing', id], queryFn: () => api.get(`/market/listings/${id}`), retry: false });
  const [dialog, setDialog] = useState<'report' | 'remove' | null>(null); const [reason, setReason] = useState('');
  const contact = useMutation({ mutationFn: () => api.post(`/market/listings/${id}/contact`), onSuccess: (r: any) => nav(`/chat/${r.conversation_id}`), onError: (e) => toast(errMsg(e), 'error') });
  const act = useMutation({
    mutationFn: () => api.post(`/market/listings/${id}/${dialog}`, { reason }),
    onSuccess: () => { toast(dialog === 'report' ? 'Signalement envoyé' : 'Annonce retirée', 'success'); setDialog(null); setReason(''); qc.invalidateQueries({ queryKey: ['market'] }); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const l = q.data;
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="Marketplace" title={l.title} subtitle={`${KIND[l.kind]} · ${l.category} · publié le ${fmtDate(l.created_at)}`} actions={<Link to="/marketplace" className="btn btn-secondary">Toutes les annonces</Link>} />
      <article className="card stack">
        {l.photo_file_id && <img className="market-hero" src={fileUrl(l.photo_file_id, true)} alt={l.title} />}
        <h2>{money(l.price)}</h2>
        <p style={{ whiteSpace: 'pre-wrap' }}>{l.description}</p>
        <p className="small muted">Proposé par <Link to={`/communaute/profil/${l.seller_id}`}>{l.first_name} {l.last_name}</Link></p>
        {l.status !== 'active' && <Badge kind="warning">{l.status === 'sold' ? 'Vendu' : 'Hors ligne'}</Badge>}
        <div className="row wrap">
          {!l.mine && <Button variant="primary" loading={contact.isPending} onClick={() => contact.mutate()}>Écrire au vendeur</Button>}
          {!l.mine && <Button variant="ghost" onClick={() => setDialog('report')}>Signaler</Button>}
          {!l.mine && l.can_moderate && l.status !== 'removed' && <Button variant="ghost" onClick={() => setDialog('remove')}>Retirer l’annonce</Button>}
        </div>
        <p className="small muted">La vente se règle directement entre vous : vérifiez l’article avant de payer, et donnez-vous rendez-vous sur le campus.</p>
      </article>
      {dialog && <Modal title={dialog === 'report' ? 'Signaler cette annonce' : 'Retirer cette annonce'} onClose={() => setDialog(null)} footer={<><Button variant="ghost" onClick={() => setDialog(null)}>Annuler</Button><Button variant="primary" loading={act.isPending} disabled={reason.trim().length < 5} onClick={() => act.mutate()}>Envoyer</Button></>}>
        <Field label="Motif">{(fid) => <textarea id={fid} className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field></Modal>}
    </div>
  );
}

export function MarketAdminPage() {
  const qc = useQueryClient(); const toast = useToast(); const cfg = useConfig();
  const [status, setStatus] = useState('pending');
  const [refusing, setRefusing] = useState<{ p: any; action: 'reject' | 'revoke' } | null>(null); const [note, setNote] = useState('');
  const list = useQuery({ queryKey: ['market', 'payments', status], queryFn: () => api.get(`/market/payments?status=${status}`) });
  const decide = useMutation({
    mutationFn: (v: { id: number; action: string; note?: string }) => api.post(`/market/payments/${v.id}/decide`, { action: v.action, note: v.note ?? '' }),
    onSuccess: () => { toast('Décision enregistrée', 'success'); setRefusing(null); setNote(''); qc.invalidateQueries({ queryKey: ['market'] }); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Frame>
      {cfg.data?.can_configure && <Settings c={cfg.data} />}
      <div className="alert warning">Avant d’activer un compte, vérifiez dans votre application mobile money que la somme est bien arrivée, avec la même référence.</div>
      <select className="select" style={{ maxWidth: 240 }} aria-label="Filtrer les paiements" value={status} onChange={(e) => setStatus(e.target.value)}><option value="pending">À vérifier</option><option value="approved">Validés</option><option value="rejected">Refusés</option><option value="revoked">Désactivés</option><option value="all">Tous</option></select>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} /> : list.data.length === 0 ? <Empty title="Aucun paiement dans cette liste" /> : (
        <div className="stack">{list.data.map((p: any) => (
          <article key={p.id} className="card row spread wrap">
            <div>
              <strong>{p.first_name} {p.last_name}</strong> <span className="small muted">{p.matricule ?? p.email}</span>
              <div>{money(p.amount)} · {OPERATORS[p.operator]} · {p.phone} · réf. <strong>{p.reference}</strong></div>
              <div className="small muted">{fmtDateTime(p.created_at)}{p.expires_at ? ` · expire le ${fmtDate(p.expires_at)}` : ''}{p.note ? ` · ${p.note}` : ''}</div>
            </div>
            <div className="row wrap">
              {p.status === 'pending' && <><Button variant="primary" onClick={() => confirm(`Avez-vous bien reçu ${money(p.amount)} (réf. ${p.reference}) ?`) && decide.mutate({ id: p.id, action: 'approve' })}>Activer</Button><Button variant="ghost" onClick={() => setRefusing({ p, action: 'reject' })}>Refuser</Button></>}
              {p.status === 'approved' && <Button variant="ghost" onClick={() => setRefusing({ p, action: 'revoke' })}>Désactiver</Button>}
            </div>
          </article>))}</div>)}
      {refusing && <Modal title={refusing.action === 'reject' ? 'Refuser le paiement' : 'Désactiver le compte vendeur'} onClose={() => setRefusing(null)} footer={<><Button variant="ghost" onClick={() => setRefusing(null)}>Annuler</Button><Button variant="primary" disabled={!note.trim()} loading={decide.isPending} onClick={() => decide.mutate({ id: refusing.p.id, action: refusing.action, note })}>Confirmer</Button></>}>
        <TextField label="Motif (envoyé à l’étudiant)" value={note} onChange={(e) => setNote(e.target.value)} /></Modal>}
    </Frame>
  );
}

const PREFIXES: Record<string, string> = { orange: '07, 08 ou 09', mtn: '04, 05 ou 06', moov: '01, 02 ou 03', wave: 'tout numéro mobile' };

function Settings({ c }: { c: any }) {
  const qc = useQueryClient(); const toast = useToast(); const sensitive = useSensitive();
  const [f, setF] = useState({ fee: String(c.fee || ''), duration_days: String(c.duration_days), payee: c.payee, instructions: c.instructions === c.default_instructions ? '' : c.instructions, numbers: { ...c.numbers } as Record<string, string> });
  const [err, setErr] = useState<Record<string, string>>({});
  const save = () => {
    setErr({});
    sensitive.run(() => api.put('/market/config', { ...f, fee: f.fee || 0 }), () => { toast('Réglages enregistrés', 'success'); qc.invalidateQueries({ queryKey: ['market'] }); })
      .catch((e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); });
  };
  const offered = Object.keys(OPERATORS).filter((o) => f.numbers[o]?.trim());
  return (
    <details className="card" open={!c.configured}>
      <summary><strong>Frais, numéros de paiement et consignes</strong>{!c.configured && <> <Badge kind="warning">À renseigner</Badge></>}</summary>
      <div className="stack" style={{ marginTop: 14 }}>
        <p className="small muted">Ces informations sont montrées telles quelles aux étudiants. Vérifiez chaque numéro : c’est là que les étudiants envoient l’argent. Toute modification est enregistrée dans le journal, avec votre nom, et les autres responsables sont prévenus.{c.last_change ? ` Dernière modification : ${c.last_change.updated_by_name || 'inconnu'}, le ${fmtDateTime(c.last_change.updated_at)}.` : ''}</p>
        <div className="grid cols-3" style={{ ['--gap' as any]: '12px' }}>
          <TextField label="Frais d’activation (FCFA)" type="number" min={0} step={100} value={f.fee} error={err.fee} hint="0 : le paiement est désactivé" onChange={(e) => setF({ ...f, fee: e.target.value })} />
          <TextField label="Durée de validité (jours)" type="number" min={0} value={f.duration_days} error={err.duration_days} hint="0 : sans expiration" onChange={(e) => setF({ ...f, duration_days: e.target.value })} />
          <TextField label="Nom du bénéficiaire" value={f.payee} error={err.payee} hint="Tel qu’il apparaît dans l’application mobile money" onChange={(e) => setF({ ...f, payee: e.target.value })} />
        </div>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          {Object.entries(OPERATORS).map(([k, label]) => <TextField key={k} label={`Numéro ${label}`} inputMode="tel" placeholder="Laisser vide : non proposé" hint={`Préfixe : ${PREFIXES[k]}`} value={f.numbers[k] ?? ''} error={err[`numbers.${k}`]} onChange={(e) => setF({ ...f, numbers: { ...f.numbers, [k]: e.target.value } })} />)}
        </div>
        <Field label="Consignes pour les étudiants" hint="Une consigne par ligne. Laissez vide pour utiliser le texte par défaut." error={err.instructions}>{(id) => <textarea id={id} className="textarea" rows={4} maxLength={800} placeholder={c.default_instructions} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />}</Field>
        <div className="panel-tinted stack" style={{ ['--gap' as any]: '4px' }}>
          <strong>Aperçu côté étudiant</strong>
          <span className="small">{Number(f.fee) > 0 ? `${Number(f.fee).toLocaleString('fr-FR')} FCFA` : 'Paiement désactivé'}{Number(f.duration_days) > 0 ? ` pour ${f.duration_days} jours` : Number(f.fee) > 0 ? ' (une seule fois)' : ''}{f.payee ? ` · bénéficiaire : ${f.payee}` : ''}</span>
          <span className="small">{offered.length ? offered.map((o) => `${OPERATORS[o]} ${f.numbers[o]}`).join(' · ') : 'Aucun moyen de paiement proposé'}</span>
        </div>
        <div><Button variant="primary" onClick={save}>Enregistrer</Button></div>
      </div>
      {sensitive.modal}
    </details>
  );
}
