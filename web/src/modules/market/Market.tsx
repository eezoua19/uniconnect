import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fileUrl, fmtDate, fmtDateTime, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Avatar, Badge, Button, Empty, ErrorBox, Field, FilePicker, ListSkeleton, Modal, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { PersonAvatar } from '../../components/Person';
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

function ListingCard({ l, children, showSeller = true }: { l: any; children?: React.ReactNode; showSeller?: boolean }) {
  return (
    <article className="card market-card">
      <Link to={`/marketplace/${l.id}`} className="market-photo" aria-hidden="true" tabIndex={-1}>
        {l.photo_file_id ? <img src={fileUrl(l.photo_file_id, true)} alt="" loading="lazy" /> : <I.shop size={34} />}
      </Link>
      <div className="row wrap" style={{ ['--gap' as any]: '6px' }}><Badge kind="accent">{KIND[l.kind]}</Badge><Badge>{l.category}</Badge></div>
      <h3><Link to={`/marketplace/${l.id}`}>{l.title}</Link></h3>
      <strong>{money(l.price)}</strong>
      {showSeller && <span className="small"><Link to={`/marketplace/vendeur/${l.seller_id}`}>{l.first_name} {l.last_name}</Link></span>}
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
  const auth = useAuth(); const cfg = useConfig(); const qc = useQueryClient(); const toast = useToast();
  const [editing, setEditing] = useState<any | 'new' | null>(null);
  const mine = useQuery({ queryKey: ['market', 'mine'], queryFn: () => api.get('/market/listings?mine=1') });
  const setStatus = useMutation({
    mutationFn: (v: { id: number; status: string }) => api.post(`/market/listings/${v.id}/status`, { status: v.status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['market'] }), onError: (e) => toast(errMsg(e), 'error'),
  });
  if (cfg.isLoading) return <Frame><ListSkeleton /></Frame>;
  if (cfg.error) return <Frame><ErrorBox error={cfg.error} /></Frame>;
  const c = cfg.data, me = c.me, active = me.status === 'active';
  const myId = auth.me?.user.id;
  if (!c.can_sell) return <Frame><div className="alert">La vente est réservée aux comptes étudiants. Vous pouvez consulter les annonces.</div></Frame>;
  return (
    <Frame actions={active && <Button variant="primary" onClick={() => setEditing('new')}><I.plus /> Nouvelle annonce</Button>}>
      {active && myId && <div className="row wrap"><Link to={`/marketplace/vendeur/${myId}`} className="btn btn-secondary"><I.users size={16} /> Voir mon profil Marketplace</Link></div>}
      {active && <div className="alert success">Abonnement vendeur actif{me.expires_at ? ` jusqu’au ${fmtDate(me.expires_at)}` : ''}.{me.pending ? ' Un renouvellement est en cours de vérification.' : ''}</div>}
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

/** Lien de paiement d'un opérateur, avec le montant du forfait. Seules les adresses https:// sont suivies. */
function payLink(template: string | undefined, fee: number) {
  if (!template) return null;
  try { const u = new URL(template.replaceAll('{montant}', String(fee))); return u.protocol === 'https:' ? u : null; } catch { return null; }
}

function PaymentCard({ c, renew }: { c: any; renew: boolean }) {
  const qc = useQueryClient(); const toast = useToast();
  const ops: string[] = c.operators;
  const [planId, setPlanId] = useState<string>(c.plans[0]?.id);
  const [chosen, setOperator] = useState<string>(ops[0] ?? 'orange');
  const operator = ops.includes(chosen) ? chosen : ops[0] ?? 'orange';   // un moyen retiré par l'administration n'est plus sélectionné
  const [f, setF] = useState({ phone: '', reference: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const plan = c.plans.find((p: any) => p.id === planId) ?? c.plans[0];
  const link = payLink(c.links[operator], plan?.fee ?? 0);
  const number: string = c.numbers[operator];
  const send = useMutation({
    mutationFn: () => api.post('/market/payments', { ...f, operator, plan: plan.id, fee: plan.fee }),
    onSuccess: () => { toast('Paiement déclaré : l’administration va le vérifier', 'success'); qc.invalidateQueries({ queryKey: ['market'] }); },
    onError: (e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); },
  });
  if (!c.configured) return <div className="alert warning">L’abonnement vendeur n’est pas encore ouvert : l’administration n’a pas renseigné les forfaits et les moyens de paiement.</div>;
  const duration = (d: number) => (d > 0 ? `${d} jours` : 'une seule fois');
  return (
    <section className="card stack">
      <h2>{renew ? 'Renouveler mon abonnement vendeur' : 'S’abonner pour vendre'}</h2>
      <p className="muted">Un abonnement vous permet de publier vos articles et services, et d’avoir votre profil Marketplace visible des autres étudiants.</p>
      {c.plans.length > 1 && (
        <div className="market-plans" role="radiogroup" aria-label="Forfait">
          {c.plans.map((p: any) => (
            <button key={p.id} type="button" role="radio" aria-checked={p.id === plan.id} className={`market-plan${p.id === plan.id ? ' on' : ''}`} onClick={() => setPlanId(p.id)}>
              <strong>{p.label}</strong><span>{money(p.fee)}</span><span className="small muted">{duration(p.days)}</span>
            </button>))}
        </div>)}
      {c.plans.length === 1 && <p><strong>{plan.label}</strong> : {money(plan.fee)}, {duration(plan.days)}.</p>}

      <h3>1. Payer {money(plan.fee)}</h3>
      <div className="segmented" role="group" aria-label="Moyen de paiement" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
        {ops.map((o) => <button key={o} type="button" aria-pressed={operator === o} onClick={() => setOperator(o)}>{OPERATORS[o]}</button>)}
      </div>
      <div className="panel-tinted stack" style={{ ['--gap' as any]: '8px' }}>
        {link && <div className="row wrap">
          <a className="btn btn-primary" href={link.href} target="_blank" rel="noopener noreferrer">Payer {money(plan.fee)} avec {OPERATORS[operator]}</a>
          <span className="small muted">Page de paiement : {link.hostname}. Vous reviendrez ici ensuite pour saisir la référence.</span>
        </div>}
        {number && <div className="row wrap">
          <span>{link ? 'Ou envoyez' : 'Envoyez'} {money(plan.fee)} sur le numéro {OPERATORS[operator]} : <strong>{number}</strong>{c.payee ? ` (${c.payee})` : ''}</span>
          <Button size="sm" variant="ghost" onClick={() => navigator.clipboard?.writeText(number).then(() => toast('Numéro copié', 'success'), () => {})}>Copier le numéro</Button>
        </div>}
        {!link && !number && <span className="small">Ce moyen de paiement n’est pas disponible.</span>}
      </div>

      <h3>2. Envoyer la référence</h3>
      <p className="small muted">Après le paiement, vous recevez un SMS ou une notification avec une référence de transaction. Recopiez-la ici.</p>
      <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
        <TextField label="Numéro qui a payé" inputMode="tel" placeholder="07 00 00 00 00" value={f.phone} error={err.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <TextField label="Référence de la transaction" value={f.reference} error={err.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
      </div>
      {c.instructions && <div className="panel-tinted stack" style={{ ['--gap' as any]: '4px' }}><strong>Consignes de l’administration</strong>{c.instructions.split('\n').filter(Boolean).map((l: string, i: number) => <p key={i} className="small" style={{ margin: 0 }}>{l}</p>)}</div>}
      <p className="small muted">L’administration vérifie la réception puis active votre abonnement. Une fausse référence peut entraîner le blocage du compte.</p>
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
        <p className="small muted">Proposé par <Link to={`/marketplace/vendeur/${l.seller_id}`}>{l.first_name} {l.last_name}</Link> · <Link to={`/marketplace/vendeur/${l.seller_id}`}>voir son profil Marketplace</Link></p>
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
type PlanRow = { label: string; fee: string; days: string };

function Settings({ c }: { c: any }) {
  const qc = useQueryClient(); const toast = useToast(); const sensitive = useSensitive();
  const [plans, setPlans] = useState<PlanRow[]>(c.plans.map((p: any) => ({ label: p.label, fee: String(p.fee), days: String(p.days) })));
  const [f, setF] = useState({ payee: c.payee, instructions: c.instructions === c.default_instructions ? '' : c.instructions, numbers: { ...c.numbers } as Record<string, string>, links: { ...c.links } as Record<string, string> });
  const [err, setErr] = useState<Record<string, string>>({});
  const setPlan = (i: number, patch: Partial<PlanRow>) => setPlans(plans.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const save = () => {
    setErr({});
    sensitive.run(() => api.put('/market/config', { ...f, plans: plans.map((p) => ({ label: p.label, fee: p.fee, days: p.days || 0 })) }), () => { toast('Réglages enregistrés', 'success'); qc.invalidateQueries({ queryKey: ['market'] }); })
      .catch((e: any) => { setErr(e.fields ?? {}); toast(errMsg(e), 'error'); });
  };
  const offered = Object.keys(OPERATORS).filter((o) => f.numbers[o]?.trim() || f.links[o]?.trim());
  return (
    <details className="card" open={!c.configured}>
      <summary><strong>Abonnement : prix, moyens de paiement et consignes</strong>{!c.configured && <> <Badge kind="warning">À renseigner</Badge></>}</summary>
      <div className="stack" style={{ marginTop: 14 }}>
        <p className="small muted">Ces informations sont montrées telles quelles aux étudiants. Vérifiez chaque numéro et chaque lien : c’est là que les étudiants envoient l’argent. Toute modification est enregistrée dans le journal avec votre nom, et les autres responsables sont prévenus.{c.last_change ? ` Dernière modification : ${c.last_change.updated_by_name || 'inconnu'}, le ${fmtDateTime(c.last_change.updated_at)}.` : ''}</p>

        <h3>Forfaits d’abonnement</h3>
        {err.plans && <div className="alert error" role="alert">{err.plans}</div>}
        {plans.length === 0 && <p className="small muted">Aucun forfait : le paiement est désactivé et personne ne peut s’abonner.</p>}
        {plans.map((p, i) => (
          <div key={i} className="grid cols-3" style={{ ['--gap' as any]: '12px', alignItems: 'end' }}>
            <TextField label={`Nom du forfait ${i + 1}`} placeholder="Ex. Mensuel" value={p.label} error={err[`plans.${i}.label`]} onChange={(e) => setPlan(i, { label: e.target.value })} />
            <TextField label={`Prix du forfait ${i + 1} (FCFA)`} type="number" min={100} step={100} value={p.fee} error={err[`plans.${i}.fee`]} onChange={(e) => setPlan(i, { fee: e.target.value })} />
            <div className="row" style={{ alignItems: 'end' }}>
              <div className="grow"><TextField label={`Durée du forfait ${i + 1} (jours)`} type="number" min={0} hint="0 : sans expiration" value={p.days} error={err[`plans.${i}.days`]} onChange={(e) => setPlan(i, { days: e.target.value })} /></div>
              <Button variant="ghost" aria-label={`Supprimer le forfait ${i + 1}`} onClick={() => setPlans(plans.filter((_, j) => j !== i))}><I.trash size={16} /></Button>
            </div>
          </div>))}
        {plans.length < 4 && <div><Button variant="secondary" onClick={() => setPlans([...plans, { label: '', fee: '', days: '30' }])}><I.plus /> Ajouter un forfait</Button></div>}

        <h3>Moyens de paiement</h3>
        <TextField label="Nom du bénéficiaire" value={f.payee} error={err.payee} hint="Tel qu’il apparaît dans l’application mobile money" onChange={(e) => setF({ ...f, payee: e.target.value })} />
        <p className="small muted">Pour chaque moyen, renseignez un numéro, un lien de paiement, ou les deux. Avec un lien, le bouton « Payer » envoie l’étudiant directement sur la page de paiement. Écrivez <code>{'{montant}'}</code> dans le lien pour y mettre automatiquement le prix du forfait (ex. <code>https://pay.wave.com/m/…/?amount={'{montant}'}</code>). Laissez vide un moyen que vous ne proposez pas.</p>
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          {Object.entries(OPERATORS).map(([k, label]) => (
            <div key={k} className="card stack" style={{ ['--gap' as any]: '8px' }}>
              <strong>{label}</strong>
              <TextField label={`Numéro ${label}`} inputMode="tel" hint={`Préfixe : ${PREFIXES[k]}`} value={f.numbers[k] ?? ''} error={err[`numbers.${k}`]} onChange={(e) => setF({ ...f, numbers: { ...f.numbers, [k]: e.target.value } })} />
              <TextField label={`Lien de paiement ${label}`} type="url" placeholder="https://…" value={f.links[k] ?? ''} error={err[`links.${k}`]} onChange={(e) => setF({ ...f, links: { ...f.links, [k]: e.target.value } })} />
            </div>))}
        </div>

        <Field label="Consignes pour les étudiants" hint="Une consigne par ligne. Laissez vide pour utiliser le texte par défaut." error={err.instructions}>{(id) => <textarea id={id} className="textarea" rows={4} maxLength={800} placeholder={c.default_instructions} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />}</Field>
        <div className="panel-tinted stack" style={{ ['--gap' as any]: '4px' }}>
          <strong>Aperçu côté étudiant</strong>
          <span className="small">{plans.length ? plans.map((p) => `${p.label || 'Forfait'} : ${Number(p.fee) > 0 ? Number(p.fee).toLocaleString('fr-FR') + ' FCFA' : '?'}${Number(p.days) > 0 ? `, ${p.days} jours` : ', une seule fois'}`).join(' · ') : 'Abonnement désactivé'}{f.payee ? ` · bénéficiaire : ${f.payee}` : ''}</span>
          <span className="small">{offered.length ? offered.map((o) => `${OPERATORS[o]}${f.links[o]?.trim() ? ' (bouton Payer)' : ''}${f.numbers[o]?.trim() ? ` ${f.numbers[o]}` : ''}`).join(' · ') : 'Aucun moyen de paiement proposé'}</span>
        </div>
        <div><Button variant="primary" onClick={save}>Enregistrer</Button></div>
      </div>
      {sensitive.modal}
    </details>
  );
}

/** Profil Marketplace d'un vendeur : ses informations publiques et ses annonces. */
export function SellerPage() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast();
  const q = useQuery({ queryKey: ['market', 'seller', id], queryFn: () => api.get(`/market/sellers/${id}`), retry: false });
  const write = useMutation({ mutationFn: () => api.post('/chat/conversations', { kind: 'direct', user_id: Number(id) }), onSuccess: (r: any) => nav(`/chat/${r.id}`), onError: (e) => toast(errMsg(e), 'error') });
  if (q.isLoading) return <ListSkeleton />;
  if (q.error) return <ErrorBox error={q.error} />;
  const s = q.data;
  const cohort = [s.level_code, s.program_code].filter(Boolean).join(' ');
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="Marketplace" title={`${s.first_name} ${s.last_name}`}
        subtitle={[cohort, s.member_since ? `vendeur depuis le ${fmtDate(s.member_since)}` : null].filter(Boolean).join(' · ')}
        actions={<><Link to="/marketplace" className="btn btn-secondary">Toutes les annonces</Link>{!s.mine && <Button variant="primary" loading={write.isPending} onClick={() => write.mutate()}>Écrire au vendeur</Button>}{s.mine && <Link to="/marketplace/vendre" className="btn btn-primary">Gérer mes annonces</Link>}</>} />
      <div className="row wrap" style={{ ['--gap' as any]: '10px' }}>
        <PersonAvatar person={s} size="lg" />
        <Badge kind={s.active ? 'success' : 'warning'}>{s.active ? 'Abonnement actif' : 'Abonnement inactif'}</Badge>
        <span className="small muted">{s.listings.filter((l: any) => l.status === 'active').length} annonce(s) en ligne</span>
      </div>
      {!s.active && <div className="alert warning">{s.mine ? 'Votre abonnement n’est pas actif : vos annonces ne sont pas visibles des autres étudiants.' : 'Cet abonnement n’est pas actif : ce profil n’est visible que de la modération.'}</div>}
      {s.listings.length === 0 ? <Empty title="Aucune annonce pour le moment" icon={<I.shop size={36} />} /> : <div className="market-grid">{s.listings.map((l: any) => <ListingCard key={l.id} l={l} showSeller={false}>{l.status === 'sold' && <Badge kind="success">Vendu</Badge>}{l.status === 'removed' && <Badge kind="danger">Retirée</Badge>}</ListingCard>)}</div>}
    </div>
  );
}
