import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, fmtDateTime } from '../../lib/api';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, PageHead, TextField, errMsg, useToast } from '../../components/ui';
import { AuthShell, Honeypot, focusFirstError, validateEmail } from '../auth/AuthPages';
import { useSensitive } from '../admin/Admin';

const STATUS_KIND: Record<string, 'success' | 'warning' | 'danger' | 'accent' | undefined> = { received: 'accent', in_review: 'warning', accepted: 'success', rejected: 'danger' };
const STATUS_LABEL: Record<string, string> = { received: 'Reçue', in_review: 'En cours d’examen', accepted: 'Acceptée', rejected: 'Refusée' };

/** Page publique : un futur étudiant dépose sa demande, sans compte. Rien n'est joint ; un code de dossier permet le suivi. */
export function PreRegisterPage() {
  const info = useQuery({ queryKey: ['admissions-info'], queryFn: () => api.get('/admissions/info').catch(() => null) });
  const [f, setF] = useState({ first_name: '', last_name: '', email: '', phone: '', program_id: '', level_id: '', message: '', consent: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [hp, setHp] = useState('');
  const shownAt = useRef(Date.now());
  const set = (k: string) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!f.first_name.trim()) local.first_name = 'Saisissez votre prénom';
    if (!f.last_name.trim()) local.last_name = 'Saisissez votre nom';
    const em = validateEmail(f.email); if (em) local.email = em;
    if (!f.program_id) local.program_id = 'Choisissez une filière';
    if (!f.level_id) local.level_id = 'Choisissez un niveau';
    if (!f.consent) local.consent = 'Cochez la case pour envoyer votre demande';
    if (Object.keys(local).length) { setErrors(local); setError('Corrigez les champs signalés.'); focusFirstError(); return; }
    setBusy(true); setError(''); setErrors({});
    try {
      const r = await api.post('/admissions/apply', { ...f, program_id: Number(f.program_id), level_id: Number(f.level_id), hp_check: hp, _ts: shownAt.current });
      setCode(r.code);
    } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); focusFirstError(); }
      setError(errMsg(err));
    } finally { setBusy(false); }
  }

  if (code) {
    return (
      <AuthShell>
        <h2>Demande envoyée</h2>
        <p className="muted">Gardez bien votre code de dossier : avec votre adresse e-mail, il permet de suivre l’état de votre demande.</p>
        <p style={{ margin: '16px 0' }}><strong data-testid="prereg-code" style={{ fontSize: 28, letterSpacing: 2 }}>{code}</strong></p>
        <p className="small muted">Une confirmation est aussi envoyée à votre adresse e-mail, si l’envoi des e-mails est actif.</p>
        <Link className="btn btn-primary" to="/pre-inscription/suivi">Suivre ma demande</Link>
      </AuthShell>
    );
  }

  const open = info.data?.open === true;
  return (
    <AuthShell>
      <h2>Pré-inscription</h2>
      <p className="muted" style={{ marginBottom: 20 }}>Vous n’êtes pas encore étudiant ? Déposez votre demande : l’administration l’examinera. Aucun document n’est demandé ici, et ce n’est pas encore un compte UniConnect.</p>
      {info.isLoading && <div className="alert info" role="status">Chargement…</div>}
      {info.data && !open && <div className="alert info" role="status">Les pré-inscriptions ne sont pas ouvertes pour le moment. Réessayez plus tard, ou contactez la scolarité.</div>}
      {open && (
        <form className="stack" onSubmit={submit} noValidate>
          {error && <div className="alert error" role="alert">{error}</div>}
          <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
            <TextField label="Prénom" required value={f.first_name} onChange={set('first_name')} error={errors.first_name} />
            <TextField label="Nom" required value={f.last_name} onChange={set('last_name')} error={errors.last_name} />
          </div>
          <TextField label="Adresse e-mail" type="email" autoComplete="email" required value={f.email} onChange={set('email')} error={errors.email} />
          <TextField label="Téléphone (facultatif)" type="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} error={errors.phone} />
          <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
            <Field label="Filière souhaitée" error={errors.program_id}>{(id, a) => (
              <select id={id} className="select" {...a} required value={f.program_id} onChange={set('program_id')}>
                <option value="">Choisir…</option>{(info.data?.programs ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>)}</Field>
            <Field label="Niveau souhaité" error={errors.level_id}>{(id, a) => (
              <select id={id} className="select" {...a} required value={f.level_id} onChange={set('level_id')}>
                <option value="">Choisir…</option>{(info.data?.levels ?? []).map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>)}</Field>
          </div>
          <Field label="Message (facultatif)" error={errors.message} hint="Précisez votre situation ou vos questions.">{(id, a) => (
            <textarea id={id} className="textarea" rows={3} maxLength={1000} {...a} value={f.message} onChange={set('message')} />)}</Field>
          <Honeypot value={hp} onChange={setHp} />
          <div className={`field ${errors.consent ? 'has-error' : ''}`}>
            <label className="check"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} aria-invalid={errors.consent ? true : undefined} />
              J’accepte que ces informations soient lues par l’administration pour traiter ma demande de pré-inscription.</label>
            {errors.consent && <span className="error-text" role="alert">{errors.consent}</span>}
          </div>
          <p className="small muted">
            {info.data?.retention_days ? `Les dossiers traités sont supprimés ${info.data.retention_days} jours après la décision. ` : ''}
            Détails : <Link to="/confidentialite">politique de confidentialité</Link>.
          </p>
          <Button type="submit" variant="primary" size="lg" loading={busy}>Envoyer ma demande</Button>
        </form>
      )}
      <p className="small" style={{ marginTop: 16 }}><Link to="/pre-inscription/suivi">Suivre une demande déjà envoyée</Link> · <Link to="/connexion">Déjà étudiant ? Se connecter</Link></p>
    </AuthShell>
  );
}

/** Page publique : suivi d'une demande avec le code de dossier et l'adresse e-mail. */
export function PreRegisterStatusPage() {
  const [code, setCode] = useState(''); const [email, setEmail] = useState('');
  const [res, setRes] = useState<any>(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setRes(null);
    try { setRes(await api.post('/admissions/status', { code, email })); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <AuthShell>
      <h2>Suivre ma pré-inscription</h2>
      <form className="stack" onSubmit={submit} style={{ marginTop: 12 }}>
        {error && <div className="alert error" role="alert">{error}</div>}
        <TextField label="Code de dossier" required placeholder="PRE-XXXXXXXX" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
        <TextField label="Adresse e-mail" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        <Button type="submit" variant="primary" loading={busy}>Voir l’état de ma demande</Button>
      </form>
      {res && (
        <section className="card" style={{ marginTop: 16 }} aria-label="État du dossier">
          <p>Bonjour {res.first_name}. Votre dossier est : <Badge kind={STATUS_KIND[res.status]}>{res.status_label}</Badge></p>
          {res.public_note && <p style={{ marginTop: 8 }}>{res.public_note}</p>}
          <p className="small muted" style={{ marginTop: 8 }}>Déposé le {fmtDateTime(res.created_at)} · mis à jour le {fmtDateTime(res.updated_at)}</p>
        </section>
      )}
      <p className="small" style={{ marginTop: 16 }}><Link to="/pre-inscription">Déposer une demande</Link></p>
    </AuthShell>
  );
}

/** Administration : ouvrir/fermer les pré-inscriptions, fixer la conservation, traiter les dossiers. */
export function AdmissionsAdminPage() {
  const qc = useQueryClient(); const toast = useToast(); const sens = useSensitive();
  const [status, setStatus] = useState(''); const [q, setQ] = useState('');
  const cfg = useQuery({ queryKey: ['admissions-config'], queryFn: () => api.get('/admissions/config') });
  const list = useQuery({ queryKey: ['admissions', status, q], queryFn: () => api.get(`/admissions?status=${status}&q=${encodeURIComponent(q)}`) });
  const [days, setDays] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<number, { status: string; public_note: string; staff_note: string }>>({});

  const saveCfg = (open: boolean, retention: number) => sens.run(
    () => api.put('/admissions/config', { open, retention_days: retention }),
    () => { toast('Réglage enregistré', 'success'); setDays(null); qc.invalidateQueries({ queryKey: ['admissions-config'] }); },
  ).catch((e) => toast(errMsg(e), 'error'));
  const decide = useMutation({
    mutationFn: ({ id, ...b }: any) => api.patch(`/admissions/${id}`, b),
    onSuccess: () => { toast('Dossier mis à jour', 'success'); qc.invalidateQueries({ queryKey: ['admissions'] }); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const remove = (id: number) => { if (confirm('Supprimer définitivement ce dossier ?')) sens.run(() => api.del(`/admissions/${id}`), () => { toast('Dossier supprimé', 'success'); qc.invalidateQueries({ queryKey: ['admissions'] }); }).catch((e) => toast(errMsg(e), 'error')); };

  return (
    <div className="stack">
      <PageHead eyebrow="Administration" title="Pré-inscriptions" subtitle="Demandes déposées par les futurs étudiants, sans compte. Aucune pièce jointe n’est collectée." />
      {sens.modal}
      <section className="card stack" aria-label="Réglages">
        {cfg.data && (<>
          <div className="row wrap">
            <Badge kind={cfg.data.open ? 'success' : undefined}>{cfg.data.open ? 'Ouvertes au public' : 'Fermées'}</Badge>
            <Button onClick={() => saveCfg(!cfg.data.open, cfg.data.retention_days)}>{cfg.data.open ? 'Fermer les pré-inscriptions' : 'Ouvrir les pré-inscriptions'}</Button>
          </div>
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <TextField label="Suppression automatique des dossiers traités, en jours (0 = jamais)" type="number" min={0} max={3650} value={days ?? String(cfg.data.retention_days)} onChange={(e) => setDays(e.target.value)} />
            <Button disabled={days === null} onClick={() => saveCfg(cfg.data.open, Math.max(0, Number(days) || 0))}>Enregistrer la durée</Button>
          </div>
          <p className="small muted">La durée est affichée aux futurs étudiants sur le formulaire. Elle est à fixer par l’établissement.</p>
        </>)}
      </section>
      <div className="row wrap">
        <label className="check">Statut <select className="select" aria-label="Filtrer par statut" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Tous</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}{list.data ? ` (${list.data.counts[k] ?? 0})` : ''}</option>)}
        </select></label>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Rechercher…" aria-label="Rechercher un dossier" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {list.isLoading ? <ListSkeleton /> : list.error ? <ErrorBox error={list.error} retry={list.refetch} /> : !list.data.items.length ? <Empty title="Aucun dossier">Les demandes déposées apparaîtront ici.</Empty> : (
        <div className="stack">
          {list.data.items.map((p: any) => {
            const e = edit[p.id] ?? { status: p.status, public_note: p.public_note ?? '', staff_note: p.staff_note ?? '' };
            const upd = (k: string, v: string) => setEdit({ ...edit, [p.id]: { ...e, [k]: v } });
            return (
              <article key={p.id} className="card stack" aria-label={`Dossier ${p.code}`}>
                <div className="row wrap" style={{ justifyContent: 'space-between' }}>
                  <strong>{p.first_name} {p.last_name}</strong>
                  <span><Badge kind={STATUS_KIND[p.status]}>{STATUS_LABEL[p.status]}</Badge> <span className="small muted">{p.code}</span></span>
                </div>
                <p className="small muted">{p.email}{p.phone ? ` · ${p.phone}` : ''} · {p.program_name ?? '—'} · {p.level_name ?? '—'} · déposé le {fmtDateTime(p.created_at)}</p>
                {p.message && <p>{p.message}</p>}
                <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
                  <Field label="Statut">{(id, a) => (
                    <select id={id} className="select" {...a} value={e.status} onChange={(ev) => upd('status', ev.target.value)}>
                      {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>)}</Field>
                  <TextField label="Message pour la personne (visible dans son suivi)" value={e.public_note} onChange={(ev) => upd('public_note', ev.target.value)} maxLength={1000} />
                </div>
                <TextField label="Note interne (jamais visible de la personne)" value={e.staff_note} onChange={(ev) => upd('staff_note', ev.target.value)} maxLength={2000} />
                <div className="row wrap">
                  <Button variant="primary" loading={decide.isPending} onClick={() => decide.mutate({ id: p.id, ...e })}>Enregistrer</Button>
                  <Button variant="ghost" onClick={() => remove(p.id)}>Supprimer</Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
