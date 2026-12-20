import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDateTime, relative } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { roleLabel } from '../../app/Shell';
import { Avatar, Badge, Button, Field, FilePicker, ListSkeleton, PageHead, Tabs, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { PublicProfileEditor } from '../community/Community';
import { setTheme, setDisplay, useDisplay, type Theme } from '../../lib/display';
import { RATES, getRate, setRate, speechSupported, type RateName } from '../../lib/speech';
import { useDnd, useSetDnd } from '../../components/DndButton';
import { mascotEnabled, setMascotEnabled, mascotSkin, setMascotSkin, SKINS, UniFigure, type Skin } from '../assist/Mascot';
import { flushQueue, syncBundle, useOfflineState, useOnline, wipeLocalData } from '../../lib/offline';
import { cachedDocIds, downloadDocs, openCachedDoc, docsSupported } from '../../lib/offlineDocs';
import { deviceName, passkeyError, passkeysAvailable, registerPasskey } from '../../lib/passkey';
import { useSensitive } from '../admin/Admin';
import { MAX_CUSTOM_MB, PRESETS, playRingtone, removeCustomFile, ringtoneLabel, setRingtone, toneName, adoptCustomFile, useRingtone } from '../../lib/ringtone';
import { BioChoice } from '../../components/BioChoice';
import { disablePush, enablePush, needsInstallOnIos, pushState, type PushState } from '../../lib/push';

export function ProfilePage() {
  const [tab, setTab] = useState<'profile' | 'security' | 'notifications'>('profile');
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px', maxWidth: 860 }}>
      <PageHead eyebrow="Mon compte" title="Profil et sécurité" />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'profile', label: 'Profil' }, { id: 'security', label: 'Sécurité' }, { id: 'notifications', label: 'Notifications' }]} />
      {tab === 'profile' && <ProfileTab />}{tab === 'security' && <SecurityTab />}{tab === 'notifications' && <NotifTab />}
    </div>
  );
}

function AcademicCard() {
  const { refresh } = useAuth(); const toast = useToast();
  const refs = useQuery({ queryKey: ['public-refs'], queryFn: () => api.get('/auth/public-refs') });
  const [f, setF] = useState({ program_id: '', level_id: '', group_id: '' });
  const groups = (refs.data?.groups ?? []).filter((g: any) => String(g.program_id) === f.program_id && String(g.level_id) === f.level_id);
  const save = useMutation({
    mutationFn: () => api.post('/auth/profile/academic', { program_id: Number(f.program_id), level_id: Number(f.level_id), group_id: f.group_id ? Number(f.group_id) : null }),
    onSuccess: () => { toast('Scolarité enregistrée : emploi du temps, cours et devoirs sont maintenant disponibles', 'success'); refresh(); }, onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <div className="card stack"><h4>Compléter ma scolarité</h4>
      <p className="small muted">Votre compte n’est rattaché à aucune filière : sans elle, l’emploi du temps, les cours, les devoirs et les examens ne peuvent pas s’afficher. Choix possible une seule fois ; ensuite, seule la scolarité peut le modifier.</p>
      <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
        <Field label="Filière">{(id, a) => <select id={id} className="select" {...a} value={f.program_id} onChange={(e) => setF({ ...f, program_id: e.target.value, group_id: '' })}><option value="">Choisir…</option>{(refs.data?.programs ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>
        <Field label="Niveau">{(id, a) => <select id={id} className="select" {...a} value={f.level_id} onChange={(e) => setF({ ...f, level_id: e.target.value, group_id: '' })}><option value="">Choisir…</option>{(refs.data?.levels ?? []).map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}</Field>
      </div>
      {groups.length > 0 && <Field label="Groupe">{(id, a) => <select id={id} className="select" {...a} value={f.group_id} onChange={(e) => setF({ ...f, group_id: e.target.value })}><option value="">Je ne sais pas encore</option>{groups.map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}</Field>}
      <div><Button variant="primary" loading={save.isPending} disabled={!f.program_id || !f.level_id} onClick={() => save.mutate()}>Enregistrer ma scolarité</Button></div>
    </div>
  );
}

function MatriculeCard() {
  const { refresh } = useAuth(); const toast = useToast();
  const [v, setV] = useState(''); const [err, setErr] = useState('');
  const ok = /^[A-Za-z0-9-]{4,20}$/.test(v.trim());
  const save = useMutation({
    mutationFn: () => api.post('/auth/profile/matricule', { matricule: v.trim() }),
    onSuccess: () => { toast('Matricule enregistré', 'success'); setErr(''); refresh(); }, onError: (e: any) => setErr(e.fields?.matricule ?? errMsg(e)),
  });
  return (
    <div className="card stack"><h4>Ajouter mon matricule</h4>
      <p className="small muted">Vous vous êtes inscrit sans matricule. Ajoutez-le dès que vous l’avez : il figure sur votre carte étudiante et permet à la scolarité de vous retrouver. Saisie possible une seule fois ; ensuite, seule la scolarité peut le corriger.</p>
      <TextField label="Matricule" value={v} onChange={(e) => setV(e.target.value)} error={err || (v.trim() && !ok ? '4 à 20 lettres, chiffres ou tirets' : undefined)} hint="Tel qu’indiqué sur votre carte d’étudiant" />
      <div><Button variant="primary" loading={save.isPending} disabled={!ok} onClick={() => save.mutate()}>Enregistrer mon matricule</Button></div>
    </div>
  );
}

function ProfileTab() {
  const { me, refresh, can } = useAuth(); const toast = useToast();
  const u = me!.user;
  const [f, setF] = useState({ first_name: u.first_name, last_name: u.last_name, bio: u.bio ?? '', phone: u.phone ?? '', show_online: !!u.show_online });
  const [photo, setPhoto] = useState<File | null>(null);
  const [mascotOn, setMascotOn] = useState(mascotEnabled);
  const [skin, setSkin] = useState<Skin>(mascotSkin);
  const save = useMutation({
    mutationFn: async () => { const up = photo ? await api.upload(photo, 'avatar') : null; return api.patch('/auth/profile', { ...f, ...(up ? { avatar_file_id: up.id } : {}) }); },
    onSuccess: () => { toast('Profil enregistré', 'success'); setPhoto(null); refresh(); }, onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <div className="stack">
    {!u.program_name && me!.roles.length === 1 && me!.roles[0] === 'student' && <AcademicCard />}
    {!u.matricule && me!.roles.includes('student') && <MatriculeCard />}
    <div className="card stack">
      <div className="row"><Avatar size="lg" first={u.first_name} last={u.last_name} fileId={u.avatar_file_id} /><div className="grow"><strong>{u.email}</strong><div className="small muted">{me!.roles.map(roleLabel).join(', ')}{u.matricule ? ` · ${u.matricule}` : ''}</div>{u.program_name && <div className="small muted">{u.program_name} · {u.level_name} {u.group_name ? `· ${u.group_name}` : ''} · {u.academic_year}</div>}</div></div>
      <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Prénom" value={f.first_name} onChange={(e) => setF({ ...f, first_name: e.target.value })} /><TextField label="Nom" value={f.last_name} onChange={(e) => setF({ ...f, last_name: e.target.value })} /></div>
      <TextField label="Téléphone" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} hint="Visible uniquement par l’administration, jamais par les autres utilisateurs" />
      <label className="field"><span className="label">Présentation (visible sur ton profil public)</span><textarea className="textarea" maxLength={500} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} /></label>
      <label className="check"><input type="checkbox" checked={mascotOn} onChange={(e) => { setMascotOn(e.target.checked); setMascotEnabled(e.target.checked); }} /> Mascotte animée « Uni » (se promène sur la page ; elle s’immobilise si vous réduisez les animations)</label>
      <fieldset className="skin-picker">
        <legend>Aspect d’Uni</legend>
        <div className="skin-options">{SKINS.map((k) => (
          <label className="skin-opt" key={k.id} data-skin={k.id}>
            <input type="radio" name="uni-skin" value={k.id} checked={skin === k.id} onChange={() => { setSkin(k.id); setMascotSkin(k.id); }} />
            <UniFigure skin={k.id} size={44} /><span>{k.label}</span>
          </label>))}
        </div>
        <p className="small faint" style={{ margin: 0 }}>Choix personnel, conservé sur cet appareil. Il change aussi la mascotte qui se promène sur la page.</p>
      </fieldset>
      <label className="check"><input type="checkbox" checked={f.show_online} onChange={(e) => setF({ ...f, show_online: e.target.checked })} /> Afficher mon statut « en ligne » dans la messagerie</label>
      <div className="row wrap"><FilePicker onPick={setPhoto} accept=".png,.jpg,.jpeg,.webp" label="Changer ma photo" /></div>
      <div className="row"><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Enregistrer</Button><Button variant="ghost" onClick={() => api.post('/auth/onboarding', { done: false }).then(() => refresh())}>Revoir la visite guidée</Button></div>
    </div>
    {can('social.use') && <PublicProfileEditor />}
    <DisplayCard />
    </div>
  );
}

function SecurityTab() {
  const { me } = useAuth(); const toast = useToast(); const qc = useQueryClient();
  const [pw, setPw] = useState({ current: '', next: '' }); const [err, setErr] = useState('');
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api.get('/auth/sessions') });
  const history = useQuery({ queryKey: ['login-history'], queryFn: () => api.get('/auth/history') });
  const change = useMutation({ mutationFn: () => api.post('/auth/password', pw), onSuccess: () => { toast('Mot de passe modifié — vos autres sessions ont été fermées', 'success'); setPw({ current: '', next: '' }); setErr(''); qc.invalidateQueries({ queryKey: ['sessions'] }); }, onError: (e: any) => setErr(e.fields?.next ?? errMsg(e)) });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`/auth/sessions/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }) });
  return (
    <div className="stack">
      <PasskeyCard />
      <div className="card stack"><h4>Double authentification</h4>
        <p className="small muted">{me!.mfa.enabled ? 'Active : un code à 6 chiffres est demandé à chaque connexion.' : me!.mfa.required ? 'Obligatoire pour votre rôle.' : 'Non activée.'}</p>
        <div><Badge kind={me!.mfa.enabled ? 'success' : 'warning'} dot>{me!.mfa.enabled ? 'Activée' : 'Désactivée'}</Badge></div></div>
      <div className="card stack"><h4>Changer mon mot de passe</h4>
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}><TextField label="Mot de passe actuel" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /><TextField label="Nouveau mot de passe" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} hint="10 caractères minimum, avec majuscules, minuscules et un chiffre" /></div>
        <div><Button variant="primary" loading={change.isPending} disabled={!pw.current || pw.next.length < 10} onClick={() => change.mutate()}>Modifier</Button></div></div>
      <div className="card"><h4 style={{ marginBottom: 10 }}>Appareils connectés</h4>
        {sessions.isLoading ? <ListSkeleton rows={2} /> : sessions.data?.map((s: any) => <div key={s.id} className="list-row"><I.lock size={16} className="faint" /><div className="grow"><strong>{(s.user_agent ?? '').slice(0, 70) || 'Appareil inconnu'}</strong><div className="small muted">{s.ip} · dernière activité {relative(s.last_used_at)}</div></div>{s.current ? <Badge kind="success">Cet appareil</Badge> : <Button size="sm" onClick={() => revoke.mutate(s.id)}>Déconnecter</Button>}</div>)}</div>
      <div className="card"><h4 style={{ marginBottom: 10 }}>Dernières connexions</h4>
        <div className="divider-list">{history.data?.slice(0, 10).map((h: any, i: number) => <div key={i} className="list-row"><Badge kind={h.success ? 'success' : 'danger'}>{h.success ? 'Réussie' : 'Échec'}</Badge><div className="grow small">{fmtDateTime(h.created_at)} · {h.ip}</div></div>)}</div></div>
      <MyDataCard />
    </div>
  );
}

/** Face ID / empreinte : réservé aux comptes étudiants ; l'appareil vérifie la personne, le serveur ne reçoit qu'une clé publique. */
function PasskeyCard() {
  const toast = useToast(); const qc = useQueryClient(); const sensitive = useSensitive();
  const [supported, setSupported] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { passkeysAvailable().then(setSupported); }, []);
  const list = useQuery({ queryKey: ['passkeys'], queryFn: () => api.get('/auth/passkeys') });
  if (!list.data?.eligible) return null;
  const creds: any[] = list.data.credentials;
  async function add() {
    setBusy(true);
    try { await sensitive.run(() => registerPasskey(deviceName()), () => { toast('Face ID / empreinte activé sur cet appareil', 'success'); qc.invalidateQueries({ queryKey: ['passkeys'] }); }); }
    catch (e) { toast(passkeyError(e), 'error'); } finally { setBusy(false); }
  }
  async function remove(id: string) {
    try { await sensitive.run(() => api.del(`/auth/passkeys/${encodeURIComponent(id)}`), () => { toast('Appareil retiré', 'success'); qc.invalidateQueries({ queryKey: ['passkeys'] }); }); } catch (e) { toast(errMsg(e), 'error'); }
  }
  return (
    <div className="card stack" id="biometrie"><h4>Connexion par Face ID ou empreinte</h4>
      <BioChoice />
      <p className="small muted">Connectez-vous d’un geste, sans taper votre mot de passe. Votre visage ou votre empreinte restent sur votre appareil : UniConnect n’en reçoit jamais de copie, seulement une clé de vérification.</p>
      {creds.map((c) => <div key={c.id} className="list-row"><I.lock size={16} className="faint" /><div className="grow"><strong>{c.name}</strong><div className="small muted">Ajouté le {fmtDateTime(c.created_at)}{c.last_used_at ? ` · utilisé ${relative(c.last_used_at)}` : ''}</div></div><Button size="sm" variant="ghost" onClick={() => confirm(`Retirer « ${c.name} » ?`) && remove(c.id)} aria-label={`Retirer ${c.name}`}>Retirer</Button></div>)}
      {supported ? <div><Button variant="primary" loading={busy} disabled={creds.length >= 5} onClick={add}><I.shield size={16} /> Activer sur cet appareil</Button></div> : <p className="small muted">Cet appareil ou ce navigateur ne propose ni Face ID, ni empreinte, ni code de déverrouillage : ouvrez cette page depuis votre téléphone.</p>}
      {sensitive.modal}
    </div>
  );
}

function MyDataCard() {
  const { me } = useAuth(); const toast = useToast();
  const [del, setDel] = useState({ password: '', confirmation: '' }); const [open, setOpen] = useState(false);
  const isAdmin = me!.roles.some((r: string) => r === 'admin' || r === 'superadmin');
  const exportData = useMutation({
    mutationFn: async () => {
      const data = await api.get('/privacy/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = 'mes-donnees-uniconnect.json'; a.click(); URL.revokeObjectURL(url);
    },
    onSuccess: () => toast('Export téléchargé', 'success'), onError: (e) => toast(errMsg(e), 'error'),
  });
  const remove = useMutation({
    mutationFn: () => api.post('/privacy/delete-account', del),
    onSuccess: () => { wipeLocalData(); window.dispatchEvent(new Event('uc:unauthenticated')); },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <div className="card stack"><h4>Mes données personnelles</h4>
      <p className="small muted">Téléchargez une copie de vos données (profil, dépôts, présences, messages envoyés, notifications…). Les secrets de sécurité et les données d’autres personnes n’y figurent pas.</p>
      <div><Button loading={exportData.isPending} onClick={() => exportData.mutate()}>Télécharger mes données</Button></div>
      <div className="divider" />
      <h4>Supprimer mon compte</h4>
      {isAdmin ? <p className="small muted">Un compte d’administration ne peut être supprimé que par un Super Administrateur.</p> : !open ? (
        <div><Button variant="danger" onClick={() => setOpen(true)}>Supprimer mon compte…</Button></div>
      ) : (
        <div className="stack">
          <div className="alert warning" role="alert">Action définitive. Votre identité est effacée et votre accès fermé. Les copies, notes, présences et résultats déjà enregistrés sont conservés par l’établissement sans lien nominatif ; vos messages restent visibles de vos interlocuteurs sous « Compte supprimé ».</div>
          <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
            <TextField label="Mot de passe" type="password" autoComplete="current-password" value={del.password} onChange={(e) => setDel({ ...del, password: e.target.value })} />
            <TextField label="Tapez SUPPRIMER pour confirmer" value={del.confirmation} onChange={(e) => setDel({ ...del, confirmation: e.target.value })} />
          </div>
          <div className="row"><Button variant="danger" loading={remove.isPending} disabled={!del.password || del.confirmation !== 'SUPPRIMER'} onClick={() => remove.mutate()}>Supprimer définitivement</Button><Button variant="ghost" onClick={() => { setOpen(false); setDel({ password: '', confirmation: '' }); }}>Annuler</Button></div>
        </div>
      )}
    </div>
  );
}

function PushCard() {
  const toast = useToast();
  const [state, setState] = useState<PushState | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  const refresh = () => { pushState().then(setState).catch(() => setState('unsupported')); };
  useEffect(refresh, []);
  async function toggle() {
    setBusy(true);
    try { if (state === 'on') await disablePush(); else await enablePush(); refresh(); toast(state === 'on' ? 'Notifications désactivées sur cet appareil' : 'Notifications activées sur cet appareil', 'success'); }
    catch (e) { toast(errMsg(e), 'error'); refresh(); } finally { setBusy(false); }
  }
  async function test() {
    setBusy(true);
    try { const r = await api.post('/push/test', {}); toast(r.sent ? 'Notification envoyée : regardez votre écran.' : 'Aucun appareil n’a reçu l’essai.', r.sent ? 'success' : 'error'); }
    catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }
  return (
    <div className="card stack" style={{ marginBottom: 16 }}>
      <h4>Notifications sur cet appareil</h4>
      {state === 'unsupported' && <p className="small muted">Ce navigateur ne gère pas les notifications push{needsInstallOnIos() ? ' : sur iPhone/iPad, ajoutez d’abord UniConnect à l’écran d’accueil (Partager → Sur l’écran d’accueil), puis rouvrez-le depuis l’icône' : ''}.</p>}
      {state === 'denied' && <p className="small muted">Les notifications sont bloquées pour ce site dans votre navigateur : autorisez-les dans ses réglages, puis revenez ici.</p>}
      {(state === 'on' || state === 'off') && (
        <div className="row wrap">
          <Button variant={state === 'on' ? 'secondary' : 'primary'} loading={busy} onClick={toggle}>{state === 'on' ? 'Désactiver sur cet appareil' : 'Activer sur cet appareil'}</Button>
          {state === 'on' && <Button loading={busy} onClick={test}>Envoyer un essai</Button>}
          <span className="small faint" role="status">{state === 'on' ? 'Activées sur cet appareil.' : 'Désactivées sur cet appareil.'}</span>
        </div>)}
      <p className="small faint">Vous recevez les mêmes notifications que dans l’application, selon les catégories choisies ci-dessous. Sur l’écran verrouillé, les messages, demandes et alertes de sécurité n’affichent que le titre. L’activation est propre à l’appareil et se retire à la déconnexion.</p>
    </div>
  );
}

/** Réglages d'affichage personnels (thème, taille du texte, contraste, animations) : conservés sur cet appareil, appliqués tout de suite. */
/** Sonnerie des appels entrants : sonneries intégrées en nombre illimité (par numéro) ou fichier audio de l'appareil. */
function RingtoneCard() {
  const toast = useToast(); const cur = useRingtone();
  const [playing, setPlaying] = useState(false); const stopRef = useRef<(() => void) | null>(null);
  const seed = cur.kind === 'builtin' ? cur.seed : 0;
  const halt = () => { stopRef.current?.(); stopRef.current = null; setPlaying(false); };
  useEffect(() => () => { stopRef.current?.(); }, []);   // quitter la page coupe la sonnerie d'essai
  function listen(r = cur) {
    stopRef.current?.();
    const s = playRingtone(r); setPlaying(true);
    const t = window.setTimeout(() => { s(); stopRef.current = null; setPlaying(false); }, 6000);
    stopRef.current = () => { window.clearTimeout(t); s(); };
  }
  const choose = (n: number) => { const v = Math.max(0, Math.min(9_999_999, Math.floor(n) || 0)); const r = { kind: 'builtin' as const, seed: v }; setRingtone(r); listen(r); };
  async function pick(f?: File) {
    if (!f) return;
    try { await adoptCustomFile(f); toast('Sonnerie enregistrée sur cet appareil', 'success'); listen({ kind: 'custom', name: f.name }); } catch (e) { toast(e instanceof Error ? e.message : errMsg(e), 'error'); }
  }
  return (
    <div className="card stack" style={{ marginBottom: 16 }} id="sonnerie">
      <h4>Sonnerie des appels</h4>
      <p className="small muted">Actuelle sur cet appareil : <strong>{ringtoneLabel(cur)}</strong>. Choisissez parmi les modèles, tapez n’importe quel numéro (chaque numéro est une mélodie différente) ou prenez un fichier audio de votre appareil, d’où qu’il vienne.</p>
      <div className="row wrap" role="group" aria-label="Modèles de sonneries">{PRESETS.map((p, i) => <button key={p} type="button" className={`chip-filter ${cur.kind === 'builtin' && cur.seed === i ? 'on' : ''}`} aria-pressed={cur.kind === 'builtin' && cur.seed === i} onClick={() => choose(i)}>{p}</button>)}</div>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <TextField label="Numéro de sonnerie" type="number" min={0} max={9999999} value={String(seed)} onChange={(e) => choose(Number(e.target.value))} />
        <Button type="button" onClick={() => choose(seed + 1)}>Suivante</Button>
        <Button type="button" onClick={() => choose(1 + Math.floor(Math.random() * 99999))}>Au hasard</Button>
      </div>
      <div className="row wrap">
        <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>Choisir un fichier audio…<input type="file" hidden accept="audio/*,video/mp4,.mp3,.m4a,.aac,.ogg,.opus,.wav,.flac" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
        {cur.kind === 'custom' && <Button type="button" variant="ghost" onClick={async () => { await removeCustomFile(); toast('Sonnerie par défaut rétablie', 'success'); }}>Retirer mon fichier</Button>}
        <Button type="button" variant={playing ? 'danger' : 'primary'} onClick={() => (playing ? halt() : listen())} aria-pressed={playing}>{playing ? 'Arrêter' : 'Écouter'}</Button>
      </div>
      <p className="small muted">Le fichier reste sur cet appareil ({MAX_CUSTOM_MB} Mo au maximum) ; il n’est envoyé à personne. Sonnerie « {toneName(seed)} » = numéro {seed}.</p>
    </div>
  );
}

function SpeechRate({ id }: { id: string }) {
  const [r, setR] = useState<RateName>(getRate());
  return <select id={id} className="select" value={r} onChange={(e) => { const v = e.target.value as RateName; setRate(v); setR(v); }}>{(Object.keys(RATES) as RateName[]).map((k) => <option key={k} value={k}>{k === 'slow' ? 'Lente' : k === 'fast' ? 'Rapide' : 'Normale'}</option>)}</select>;
}

/** « Ne pas déranger » : l'utilisateur choisit lui-même. Deux options indépendantes, aucune n'est activée d'office. */
function DndCard() {
  const q = useDnd();
  const set = useSetDnd();
  if (q.isLoading || !q.data) return null;
  const d = q.data;
  const status = d.active
    ? d.reason === 'class' ? `Actif en ce moment : vous êtes en cours (jusqu’à ${new Date(d.until!).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}).` : 'Actif en ce moment : vous l’avez activé.'
    : 'Inactif en ce moment : vos appels sonnent et vos notifications apparaissent.';
  return (
    <div className="card stack" id="ne-pas-deranger">
      <h4>Ne pas déranger</h4>
      <p className="small muted" style={{ margin: 0 }}>Quand c’est actif, vos appels ne sonnent pas (la personne qui appelle est prévenue que vous ne souhaitez pas être dérangé) et vos notifications n’apparaissent plus sur l’appareil. Rien n’est perdu : tout reste lisible dans l’application.</p>
      <div>
        <label className="check"><input type="checkbox" aria-describedby="dnd-d1" checked={d.manual} onChange={(e) => set.mutate({ manual: e.target.checked })} /> Ne pas déranger maintenant</label>
        <div id="dnd-d1" className="small faint">Actif tant que vous ne le désactivez pas, à l’heure que vous voulez.</div>
      </div>
      <div>
        <label className="check"><input type="checkbox" aria-describedby="dnd-d2" checked={d.in_class} onChange={(e) => set.mutate({ in_class: e.target.checked })} /> Activer automatiquement pendant mes cours</label>
        <div id="dnd-d2" className="small faint">D’après votre emploi du temps. Un cours annulé ne coupe rien. Désactivé tant que vous ne cochez pas cette case.</div>
      </div>
      {d.in_class && (
        <Field label="Marge avant et après chaque cours">{(id) => (
          <select id={id} className="select" style={{ maxWidth: 220 }} value={d.buffer_min} onChange={(e) => set.mutate({ buffer_min: Number(e.target.value) })}>
            {[0, 5, 10, 15, 30].map((m) => <option key={m} value={m}>{m === 0 ? 'Aucune' : `${m} minutes`}</option>)}
          </select>)}</Field>
      )}
      <div>
        <label className="check"><input type="checkbox" aria-describedby="dnd-d3" checked={d.allow_urgent} onChange={(e) => set.mutate({ allow_urgent: e.target.checked })} /> Laisser passer les notifications urgentes</label>
        <div id="dnd-d3" className="small faint">Les alertes de sécurité de votre compte passent toujours.</div>
      </div>
      <p className="small" role="status" style={{ margin: 0 }}><Badge kind={d.active ? 'warning' : 'success'} dot>{d.active ? 'Actif' : 'Inactif'}</Badge> {status}</p>
    </div>
  );
}

function DisplayCard() {
  const d = useDisplay();
  return (
    <div className="card stack" id="affichage">
      <h4>Affichage</h4>
      <div className="grid cols-2" style={{ ['--gap' as any]: '14px' }}>
        <Field label="Thème">{(id) => (
          <select id={id} className="select" value={d.theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            <option value="system">Automatique (suit votre appareil)</option><option value="light">Clair</option><option value="dark">Sombre</option>
          </select>)}</Field>
        <Field label="Taille du texte">{(id) => (
          <select id={id} className="select" value={d.size} onChange={(e) => setDisplay({ size: e.target.value as any })}>
            <option value="normal">Normale</option><option value="large">Grande (+12 %)</option><option value="xlarge">Très grande (+25 %)</option>
          </select>)}</Field>
        <Field label="Contraste">{(id) => (
          <select id={id} className="select" value={d.contrast} onChange={(e) => setDisplay({ contrast: e.target.value as any })}>
            <option value="normal">Normal</option><option value="high">Renforcé (textes plus foncés, bordures marquées)</option>
          </select>)}</Field>
        <Field label="Animations">{(id) => (
          <select id={id} className="select" value={d.motion} onChange={(e) => setDisplay({ motion: e.target.value as any })}>
            <option value="auto">Normales (suivent les réglages de votre appareil)</option><option value="reduce">Réduites au minimum</option>
          </select>)}</Field>
      </div>
      <h5 style={{ margin: '4px 0 0' }}>Confort de lecture</h5>
      <div className="grid cols-2" style={{ ['--gap' as any]: '14px' }}>
        <Field label="Police">{(id) => (
          <select id={id} className="select" value={d.font} onChange={(e) => setDisplay({ font: e.target.value as any })}>
            <option value="default">Standard</option><option value="readable">Très lisible (Verdana, Trebuchet…)</option>
          </select>)}</Field>
        <Field label="Espacement des lettres et des mots">{(id) => (
          <select id={id} className="select" value={d.spacing} onChange={(e) => setDisplay({ spacing: e.target.value as any })}>
            <option value="normal">Normal</option><option value="wide">Élargi</option>
          </select>)}</Field>
        <Field label="Interligne">{(id) => (
          <select id={id} className="select" value={d.leading} onChange={(e) => setDisplay({ leading: e.target.value as any })}>
            <option value="normal">Normal</option><option value="relaxed">Aéré</option>
          </select>)}</Field>
        {speechSupported() && <Field label="Vitesse de la lecture à voix haute">{(id) => <SpeechRate id={id} />}</Field>}
      </div>
      <p className="small faint" style={{ margin: 0 }}>Ces choix restent sur cet appareil et ne sont jamais envoyés au serveur. La lecture à voix haute utilise la voix de votre appareil. L’espacement et l’interligne aident souvent plus que la police elle-même : essayez ce qui vous convient.</p>
    </div>
  );
}

function NotifTab() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['notif-prefs'], queryFn: () => api.get('/auth/notification-prefs') });
  const sq = useQuery({ queryKey: ['notif-settings'], queryFn: () => api.get('/auth/notification-settings') });
  const [prefs, setPrefs] = useState<any[] | null>(null);
  const [quiet, setQuiet] = useState<{ quiet_from: string | null; quiet_to: string | null; push_max_per_hour: number } | null>(null);
  const cur = prefs ?? q.data ?? [];
  const qs = quiet ?? sq.data ?? { quiet_from: null, quiet_to: null, push_max_per_hour: 6 };
  const save = useMutation({
    mutationFn: async () => {
      await api.put('/auth/notification-prefs', cur.map((p: any) => ({ category: p.category, in_app: !!p.in_app, email: !!p.email, push: !!p.push, digest: !!p.digest })));
      // Heure de l'appareil : le décalage par rapport à UTC est envoyé pour que la plage de silence suive l'heure locale
      await api.put('/auth/notification-settings', { quiet_from: qs.quiet_from || null, quiet_to: qs.quiet_from ? qs.quiet_to || null : null, utc_offset_min: -new Date().getTimezoneOffset(), push_max_per_hour: qs.push_max_per_hour });
    },
    onSuccess: () => toast('Préférences enregistrées', 'success'), onError: (e) => toast(errMsg(e), 'error'),
  });
  const set = (cat: string, k: 'in_app' | 'email' | 'push' | 'digest', v: boolean) => setPrefs(cur.map((p: any) => (p.category === cat ? { ...p, [k]: v ? 1 : 0 } : p)));
  if (q.isLoading || sq.isLoading) return <ListSkeleton />;
  const box = (p: any, k: 'in_app' | 'email' | 'push' | 'digest', label: string, disabled = false) => <input type="checkbox" aria-label={`${p.label} : ${label}`} disabled={disabled} checked={!!p[k]} onChange={(e) => set(p.category, k, e.target.checked)} />;
  return (
    <><DndCard /><PushCard /><RingtoneCard />
      <div className="card"><div className="table-wrap" style={{ border: 0 }}><table className="table"><thead><tr><th>Catégorie</th><th>Dans l’application</th><th>Sur l’appareil (push)</th><th>Par e-mail</th><th>E-mail groupé (1 par jour)</th></tr></thead>
        <tbody>{cur.map((p: any) => <tr key={p.category}><td><strong>{p.label}</strong>{p.locked && <div className="small faint">Alertes de sécurité : toujours actives</div>}</td><td>{box(p, 'in_app', 'dans l’application', p.locked)}</td><td>{box(p, 'push', 'sur l’appareil', p.locked)}</td><td>{box(p, 'email', 'par e-mail')}</td><td>{box(p, 'digest', 'e-mail groupé', p.locked || !p.email)}</td></tr>)}</tbody></table></div>
        <p className="small faint" style={{ marginTop: 10 }}>Les informations secondaires ne déclenchent jamais de notification sur l’appareil et rejoignent l’e-mail groupé. Les informations urgentes et la sécurité passent toujours.</p>
      </div>
      <div className="card stack"><h4>Silence et limites</h4>
        <div className="grid cols-3" style={{ ['--gap' as any]: '12px' }}>
          <TextField label="Pas de notification de" type="time" value={qs.quiet_from ?? ''} onChange={(e) => setQuiet({ ...qs, quiet_from: e.target.value || null })} hint="Heure de cet appareil" />
          <TextField label="jusqu’à" type="time" value={qs.quiet_to ?? ''} disabled={!qs.quiet_from} onChange={(e) => setQuiet({ ...qs, quiet_to: e.target.value || null })} />
          <Field label="Notifications push par heure, au plus">{(id) => <select id={id} className="select" value={qs.push_max_per_hour} onChange={(e) => setQuiet({ ...qs, push_max_per_hour: Number(e.target.value) })}>{[3, 6, 12, 30].map((n) => <option key={n} value={n}>{n}</option>)}</select>}</Field>
        </div>
        <p className="small faint">Pendant la plage de silence, seules les informations urgentes et la sécurité sont notifiées sur l’appareil ; tout reste lisible dans l’application.</p>
        <div><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Enregistrer</Button></div>
      </div></>
  );
}

// ───────────────────────── UniOffline ─────────────────────────
export function OfflinePage() {
  const toast = useToast(); const nav = useNavigate(); const { logout } = useAuth();
  const online = useOnline();
  const { bundle, queue } = useOfflineState();
  const [busy, setBusy] = useState(false);
  const [cached, setCached] = useState<Set<number>>(new Set());
  const [dl, setDl] = useState<{ done: number; total: number } | null>(null);
  const files = (bundle?.savedResources ?? []).filter((r: any) => r.file_id);
  useEffect(() => { void cachedDocIds().then(setCached).catch(() => {}); }, [bundle?.syncedAt]);
  async function download() {
    setDl({ done: 0, total: files.length });
    try {
      const r = await downloadDocs(files.map((f: any) => ({ file_id: f.file_id, title: f.title, size: f.file_size })), (done, total) => setDl({ done, total }));
      setCached(await cachedDocIds());
      const extra = [r.tooBig.length ? `${r.tooBig.length} trop volumineux (plafond 80 Mo)` : '', r.failed.length ? `${r.failed.length} en échec` : ''].filter(Boolean).join(', ');
      toast(`${r.saved} document(s) téléchargé(s)${r.already ? `, ${r.already} déjà présent(s)` : ''}${extra ? ` — ${extra}` : ''}`, r.failed.length || r.tooBig.length ? 'error' : 'success');
    } catch (e) { toast(errMsg(e), 'error'); } finally { setDl(null); }
  }
  const stale = bundle && Date.now() - Date.parse(bundle.syncedAt) > 24 * 3600_000;
  async function sync() {
    setBusy(true);
    try { const r = await flushQueue(); await syncBundle(); const bad = r.results.filter((x: any) => x.status !== 'applied'); toast(bad.length ? `${bad.length} opération(s) en conflit ou rejetée(s) — conservées ci-dessous` : 'Synchronisation terminée', bad.length ? 'error' : 'success'); }
    catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }
  return (
    <div className="stack" style={{ ['--gap' as any]: '20px', maxWidth: 860 }}>
      <PageHead eyebrow="UniOffline" title="Mode hors connexion" subtitle="Emploi du temps et documents favoris disponibles sans réseau. Les messages privés et les données sensibles ne sont jamais conservés sur l’appareil." />
      <div className="card row spread wrap"><div><Badge kind={online ? 'success' : 'warning'} dot>{online ? 'En ligne' : 'Hors connexion'}</Badge><div className="small muted" style={{ marginTop: 6 }}>{bundle ? <>Dernière synchronisation : <strong>{fmtDateTime(bundle.syncedAt)}</strong> {stale && <Badge kind="warning">Données potentiellement périmées</Badge>}</> : 'Aucune donnée enregistrée sur cet appareil.'}</div></div><Button variant="primary" loading={busy} disabled={!online} onClick={sync}><I.download /> Synchroniser maintenant</Button></div>
      {queue.length > 0 && <div className="card"><h4 style={{ marginBottom: 8 }}>Opérations en attente ({queue.length})</h4>{queue.map((op) => <div key={op.client_op_id} className="list-row"><div className="grow small"><strong>{op.type}</strong> · {fmtDateTime(op.at)}</div></div>)}<p className="small muted">Elles seront envoyées automatiquement au retour du réseau. Aucune modification n’est perdue silencieusement : les conflits restent listés ici.</p></div>}
      {bundle?.timetable && <div className="card"><h4 style={{ marginBottom: 8 }}>Emploi du temps enregistré ({bundle.timetable.length} séances)</h4><div className="divider-list">{bundle.timetable.slice(0, 8).map((e: any) => <div key={e.id} className="list-row"><div className="mono small" style={{ width: 150 }}>{fmtDateTime(e.starts_at)}</div><div className="grow"><strong>{e.subject}</strong><div className="small muted">{e.kind} · {e.room}</div></div>{e.status === 'cancelled' && <Badge kind="danger">Annulé</Badge>}</div>)}</div></div>}
      {bundle?.savedResources && <div className="card"><h4 style={{ marginBottom: 8 }}>Documents favoris ({bundle.savedResources.length})</h4>{bundle.savedResources.map((r: any) => <div key={r.id} className="list-row"><I.file className="faint" /><div className="grow"><strong>{r.title}</strong><div className="small muted">{r.course}</div></div>{r.file_id && cached.has(r.file_id) && <><Badge kind="success" dot>Disponible hors ligne</Badge><Button variant="secondary" size="sm" onClick={async () => { if (!(await openCachedDoc(r.file_id, r.file_name ?? r.title))) toast('Document introuvable sur cet appareil', 'error'); }}>Ouvrir</Button></>}{r.file_id && !cached.has(r.file_id) && online && <a className="btn btn-secondary btn-sm" href={`/api/files/${r.file_id}`}>Télécharger</a>}</div>)}{files.length > 0 && docsSupported() && <div className="row wrap" style={{ marginTop: 10 }}><Button variant="primary" loading={!!dl} disabled={!online} onClick={() => void download()}>{dl ? `Téléchargement ${dl.done} / ${dl.total}` : 'Télécharger mes documents à l’avance'}</Button><span className="small faint">{cached.size ? `${[...cached].filter((id) => files.some((f: any) => f.file_id === id)).length} sur ${files.length} déjà sur cet appareil. ` : ''}Ils seront lisibles sans réseau ; effacés à la déconnexion.</span></div>}{bundle.savedResources.length === 0 && <p className="muted small">Ajoutez des documents en favoris dans UniLearn pour les retrouver ici.</p>}</div>}
      <div className="card"><h4 style={{ marginBottom: 6 }}>Appareil partagé ?</h4><p className="small muted" style={{ marginBottom: 12 }}>Efface les données locales d’UniConnect et vous déconnecte.</p><Button variant="danger" onClick={async () => { if (queue.length && !confirm(`${queue.length} opération(s) hors connexion ne sont pas synchronisées et seront définitivement perdues. Continuer ?`)) return; await logout(); nav('/connexion', { replace: true }); }}>Effacer les données locales et me déconnecter</Button></div>
    </div>
  );
}
