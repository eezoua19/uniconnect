import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Field, PasswordField, TextField, errMsg } from '../../components/ui';
import { I } from '../../components/icons';
import { BrandMark } from '../../components/Brand';
import { LegalLinks } from '../../components/LegalLinks';
import { bioWord, deviceHasPasskey, forgetDevicePasskey, loginWithPasskey, passkeyError, passkeysAvailable } from '../../lib/passkey';

const BENEFITS = [
  'Ton emploi du temps, tes cours et tes devoirs, à jour en temps réel',
  'Messagerie, groupes de travail et assistant dans le même espace',
  'Installable sur téléphone, avec un mode hors connexion',
];

/** Illustration abstraite des modules (aucune donnée, aucun chiffre) : trois cartes qui flottent doucement. */
function HeroShowcase() {
  return (
    <div className="hero" aria-hidden="true">
      <div className="hero-card hero-a"><span className="hero-label">Emploi du temps</span>
        <div className="hero-bars"><i style={{ ['--w' as any]: '78%' }} /><i className="alt" style={{ ['--w' as any]: '54%' }} /><i style={{ ['--w' as any]: '66%' }} /></div></div>
      <div className="hero-card hero-b"><span className="hero-label">Messagerie</span>
        <div className="hero-chat"><i className="them" /><i className="me" /><span className="hero-typing"><b /><b /><b /></span></div></div>
      <div className="hero-card hero-c"><span className="hero-label">Présence</span>
        <div className="hero-qr">{Array.from({ length: 25 }, (_, n) => <i key={n} className={[0, 1, 5, 6, 4, 9, 10, 12, 14, 18, 20, 21, 23, 24].includes(n) ? 'on' : ''} />)}<span className="hero-tick"><I.check size={16} /></span></div></div>
    </div>
  );
}

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-aside">
        <div className="brand"><BrandMark />UniConnect</div>
        <div>
          <h1>Toute l’université, au même endroit.</h1>
          <p>Cours, messagerie, emplois du temps, présences, démarches : une plateforme unique, sécurisée et pensée pour la vie universitaire.</p>
          <ul className="auth-benefits">{BENEFITS.map((b) => <li key={b}><I.check size={16} />{b}</li>)}</ul>
        </div>
        <HeroShowcase />
      </aside>
      <main id="contenu" className="auth-main"><div className="auth-card page-enter">{children}<LegalLinks className="auth-legal" /></div></main>
    </div>
  );
}

/** Contrôles côté navigateur (retour immédiat, sans aller-retour réseau). Le serveur refait TOUS les contrôles : il reste l'autorité. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function validateEmail(v: string): string | undefined {
  if (!v.trim()) return 'Saisis ton adresse e-mail';
  if (!EMAIL_RE.test(v.trim())) return 'Adresse e-mail invalide (exemple : prenom.nom@universite.ci)';
}
export function validatePassword(v: string): string | undefined {
  const miss: string[] = [];
  if (v.length < 10) miss.push('au moins 10 caractères');
  if (!/[a-z]/.test(v) || !/[A-Z]/.test(v)) miss.push('des minuscules et des majuscules');
  if (!/\d/.test(v)) miss.push('au moins un chiffre');
  return miss.length ? `Le mot de passe doit contenir ${miss.join(', ')}` : undefined;
}
export function validateRegistration(f: { first_name: string; last_name: string; email: string; matricule: string; password: string; program_id: string; level_id: string }) {
  const e: Record<string, string> = {};
  if (!f.first_name.trim()) e.first_name = 'Saisis ton prénom';
  if (!f.last_name.trim()) e.last_name = 'Saisis ton nom';
  const em = validateEmail(f.email); if (em) e.email = em;
  if (f.matricule.trim() && !/^[A-Za-z0-9-]{4,20}$/.test(f.matricule.trim())) e.matricule = 'Matricule invalide (4 à 20 lettres, chiffres ou tirets)';
  if (!f.program_id) e.program_id = 'Choisis ta filière';
  if (!f.level_id) e.level_id = 'Choisis ton niveau';
  const pw = validatePassword(f.password); if (pw) e.password = pw;
  return e;
}
/** Place le focus sur le premier champ en erreur (lecteurs d'écran et clavier). */
export function focusFirstError() {
  window.setTimeout(() => (document.querySelector('.field.has-error input, .field.has-error select') as HTMLElement | null)?.focus(), 0);
}

/** Champ piège invisible (les robots le remplissent, pas les personnes) : voir server/src/lib/antispam.ts. */
export function Honeypot({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <div className="hp-field" aria-hidden="true"><label>Ne pas remplir ce champ<input type="text" name="hp_check" tabIndex={-1} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} /></label></div>;
}

const CODE_MINUTES = 10;
const RESEND_SECONDS = 60;
/** Compte à rebours en secondes (bouton « Renvoyer le code » : un envoi par minute). */
function useCountdown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => { window.clearTimeout(t); };
  }, [left]);
  return [left, () => setLeft(RESEND_SECONDS)] as const;
}
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
function CodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <TextField label="Code à 6 chiffres" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={value} onChange={(e) => onChange(digits(e.target.value))} hint={`Valable ${CODE_MINUTES} minutes. Regarde aussi dans les courriers indésirables.`} />;
}

/** Saisie du code de confirmation reçu par e-mail (après l'inscription, ou depuis la page de connexion). */
function VerifyCodeForm({ initialEmail, intro }: { initialEmail: string; intro?: string }) {
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState(intro ?? '');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [left, restart] = useCountdown();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- au montage seulement : un code vient d'être envoyé
  useEffect(() => { if (intro) restart(); }, []);   // un code vient d'être envoyé : renvoi possible dans une minute
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.post('/auth/verify-email', { email, code }); setDone(true); }
    catch (err) { setError(errMsg(err)); setCode(''); } finally { setBusy(false); }
  }
  async function resend() {
    setError(''); setInfo('');
    try { const r = await api.post('/auth/resend-verification', { email }); setInfo(r.message); restart(); } catch (err) { setError(errMsg(err)); }
  }
  if (done) {
    return (
      <>
        <h2>Adresse confirmée</h2>
        <div className="alert success" role="status" style={{ margin: '16px 0' }}>Ton compte est activé. Tu peux te connecter.</div>
        <Link className="btn btn-primary btn-lg" to="/connexion">Se connecter</Link>
      </>
    );
  }
  return (
    <>
      <h2>Confirme ton adresse e-mail</h2>
      <p className="muted" style={{ marginBottom: 16 }}>Saisis le code à 6 chiffres que nous venons de t’envoyer.</p>
      <form className="stack" onSubmit={submit} noValidate>
        {info && <div className="alert info" role="status">{info}</div>}
        {error && <div className="alert error" role="alert">{error}</div>}
        <TextField label="Adresse e-mail" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <CodeField value={code} onChange={setCode} />
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={code.length !== 6 || !email}>Confirmer</Button>
        <div className="row spread small">
          <Button type="button" size="sm" onClick={resend} disabled={left > 0 || !email}>{left > 0 ? `Renvoyer le code (${left} s)` : 'Renvoyer le code'}</Button>
          <Link to="/connexion">Retour à la connexion</Link>
        </div>
      </form>
    </>
  );
}

export function LoginPage() {
  const { refresh } = useAuth();
  const [bio, setBio] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const autoTried = useRef(false);
  useEffect(() => {
    passkeysAvailable().then((ok) => {
      setBio(ok);
      // Appareil déjà équipé : Face ID / empreinte se lance seul ; en cas d'échec ou d'annulation, le formulaire e-mail + mot de passe reste là
      if (ok && deviceHasPasskey() && !autoTried.current) { autoTried.current = true; void biometric(true); }
    });
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  async function biometric(auto = false) {
    setBioBusy(true); setError('');
    try { await loginWithPasskey(); await refresh(); nav('/', { replace: true }); }
    catch (err) {
      if (auto) {
        if (err instanceof ApiError && err.status === 401) forgetDevicePasskey();
        setError('Visage ou empreinte non reconnu. Connecte-toi avec ton e-mail et ton mot de passe, ou réessaie avec le bouton ci-dessous.');
        setBioBusy(false); return;
      } setError(err instanceof ApiError ? `${errMsg(err)} Si tu n’as pas encore activé cette option, connecte-toi une fois avec ton mot de passe, puis active-la dans Profil › Sécurité.` : passkeyError(err)); }
    finally { setBioBusy(false); }
  }
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [unverified, setUnverified] = useState(false);
  const [resent, setResent] = useState('');
  const [busy, setBusy] = useState(false);

  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    const em = validateEmail(email); if (em) local.email = em;
    if (!password) local.password = 'Saisis ton mot de passe';
    setFieldErr(local);
    if (Object.keys(local).length) { setError(''); focusFirstError(); return; }
    setBusy(true); setError(''); setUnverified(false); setResent('');
    try {
      const r = await api.post('/auth/login', { email, password });
      try { sessionStorage.setItem('uc-bio-offer', '1'); } catch { /* stockage indisponible */ }   // propose Face ID / empreinte à cette première connexion
      await refresh();
      nav(r.mfa ? '/mfa' : '/', { replace: true });
    } catch (err) { setError(errMsg(err)); setUnverified(err instanceof ApiError && err.code === 'email_not_verified'); } finally { setBusy(false); }
  }
  async function resend() {
    setResent('');
    try { const r = await api.post('/auth/resend-verification', { email }); setResent(r.message); } catch (err) { setResent(errMsg(err)); }
  }

  return (
    <AuthShell>
      <h2>Connexion</h2>
      <p className="muted" style={{ marginBottom: 24 }}>Retrouve tes cours, tes messages et ton emploi du temps.</p>
      <form className="stack" onSubmit={submit} noValidate>
        {error && <div className="alert error" role="alert">{error}</div>}
        {unverified && <div className="row wrap small"><Link className="btn btn-primary btn-sm" to={`/confirmer-email?email=${encodeURIComponent(email)}`}>Saisir mon code de confirmation</Link><Button type="button" size="sm" onClick={resend}>Renvoyer le code</Button>{resent && <span className="muted" role="status">{resent}</span>}</div>}
        <TextField label="Adresse e-mail" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErr.email} />
        <PasswordField label="Mot de passe" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErr.password} />
        <Button type="submit" variant="primary" size="lg" loading={busy}>Se connecter</Button>
        {bio && <Button type="button" size="lg" loading={bioBusy} onClick={() => biometric()}><I.shield size={18} /> Se connecter avec {bioWord()}</Button>}
        <div className="small"><Link to="/mot-de-passe-oublie">Mot de passe oublié ?</Link></div>
      </form>
      <div className="auth-cta"><span className="muted small">Première visite ?</span><Link className="btn btn-secondary btn-lg" to="/inscription">Créer un compte étudiant</Link></div>
      <p className="small muted" style={{ marginTop: 12 }}>Pas encore étudiant ? <Link to="/pre-inscription">Déposer une pré-inscription</Link></p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { refresh } = useAuth();
  const nav = useNavigate();
  const refs = useQuery({ queryKey: ['public-refs'], queryFn: () => api.get('/auth/public-refs').catch(() => null) });
  const [f, setF] = useState({ first_name: '', last_name: '', email: '', matricule: '', password: '', program_id: '', level_id: '', group_id: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [busy, setBusy] = useState(false);
  const [hp, setHp] = useState('');
  const shownAt = useRef(Date.now());
  const set = (k: string) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const groups = (refs.data?.groups ?? []).filter((g: any) => String(g.program_id) === f.program_id && String(g.level_id) === f.level_id);
  // Licences et masters séparés dans la liste ; le niveau proposé suit le cycle choisi (codes « M-… » = masters).
  const programs: any[] = refs.data?.programs ?? [];
  const isMaster = (p: any) => String(p.code).startsWith('M-');
  const chosen = programs.find((p) => String(p.id) === f.program_id);
  const levels = (refs.data?.levels ?? []).filter((l: any) => !chosen || String(l.code).startsWith(isMaster(chosen) ? 'M' : 'L'));
  const pickProgram = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const p = programs.find((x) => String(x.id) === e.target.value);
    const lv = (refs.data?.levels ?? []).find((l: any) => String(l.id) === f.level_id);
    const keep = !p || !lv || String(lv.code).startsWith(isMaster(p) ? 'M' : 'L');
    setF({ ...f, program_id: e.target.value, level_id: keep ? f.level_id : '', group_id: '' });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const local = validateRegistration(f);
    if (Object.keys(local).length) { setErrors(local); setError('Corrige les champs signalés.'); focusFirstError(); return; }
    setBusy(true); setError(''); setErrors({});
    try {
      const r = await api.post('/auth/register', { ...f, program_id: Number(f.program_id), level_id: Number(f.level_id), group_id: f.group_id ? Number(f.group_id) : null, hp_check: hp, _ts: shownAt.current });
      if (r?.pending) { setPending(r.message); return; }
      await refresh();
      nav('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); focusFirstError(); }
      setError(errMsg(err));
    } finally { setBusy(false); }
  }

  if (pending) {
    return (
      <AuthShell>
        <VerifyCodeForm initialEmail={f.email.trim().toLowerCase()} intro={pending} />
        <p className="small muted" style={{ marginTop: 16 }}>Sans confirmation sous 3 jours, l’inscription est annulée et tu pourras recommencer.</p>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h2>Créer un compte étudiant</h2>
      <p className="muted" style={{ marginBottom: 20 }}>Les comptes enseignants et administratifs sont créés par l’université.</p>
      <form className="stack" onSubmit={submit} noValidate>
        {refs.data?.open === false && <div className="alert info" role="status">Les inscriptions ne sont pas encore ouvertes. Réessaie bientôt, ou demande ton compte à la scolarité.</div>}
        {error && <div className="alert error" role="alert">{error}</div>}
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <TextField label="Prénom" required value={f.first_name} onChange={set('first_name')} error={errors.first_name} />
          <TextField label="Nom" required value={f.last_name} onChange={set('last_name')} error={errors.last_name} />
        </div>
        <TextField label="Adresse e-mail" type="email" autoComplete="username" required value={f.email} onChange={set('email')} error={errors.email} />
        <TextField label="Matricule (facultatif)" value={f.matricule} onChange={set('matricule')} error={errors.matricule} hint="Tel qu’indiqué sur ta carte d’étudiant. Pas encore de matricule ? Laisse vide : tu pourras l’ajouter plus tard dans Profil." />
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <Field label="Filière" error={errors.program_id}>{(id, a) => (
            <select id={id} className="select" {...a} required value={f.program_id} onChange={pickProgram}>
              <option value="">Choisir…</option>
              <optgroup label="Licences">{programs.filter((p) => !isMaster(p)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
              <optgroup label="Masters">{programs.filter(isMaster).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
            </select>)}</Field>
          <Field label="Niveau" error={errors.level_id}>{(id, a) => (
            <select id={id} className="select" {...a} required value={f.level_id} onChange={set('level_id')}>
              <option value="">Choisir…</option>{levels.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>)}</Field>
        </div>
        {groups.length > 0 && (
          <Field label="Groupe">{(id, a) => (
            <select id={id} className="select" {...a} value={f.group_id} onChange={set('group_id')}>
              <option value="">Je ne sais pas encore</option>{groups.map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>)}</Field>
        )}
        <PasswordField label="Mot de passe" autoComplete="new-password" required value={f.password} onChange={set('password')} error={errors.password} hint="10 caractères minimum, avec majuscules, minuscules et un chiffre" />
        <Honeypot value={hp} onChange={setHp} />
        <Button type="submit" variant="primary" size="lg" loading={busy}>Créer mon compte</Button>
        <p className="small muted">En créant un compte, tu acceptes les <Link to="/conditions">conditions d’utilisation</Link> et reconnais avoir lu la <Link to="/confidentialite">politique de confidentialité</Link>.</p>
        <p className="small muted">Déjà inscrit ? <Link to="/connexion">Se connecter</Link></p>
      </form>
    </AuthShell>
  );
}

export function ForgotPage({ startAtCode = false }: { startAtCode?: boolean }) {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [step, setStep] = useState<'email' | 'code'>(startAtCode ? 'code' : 'email');
  const [info, setInfo] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [left, restart] = useCountdown();
  const [hp, setHp] = useState('');
  const [emailErr, setEmailErr] = useState('');
  async function request(e?: FormEvent) {
    e?.preventDefault();
    const em = validateEmail(email); setEmailErr(em ?? ''); if (em) { focusFirstError(); return; }
    setBusy(true); setError('');
    try { const r = await api.post('/auth/forgot', { email, hp_check: hp }); setInfo(r.message); setStep('code'); restart(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  async function reset(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.post('/auth/reset', { email, code, password }); nav('/connexion', { replace: true }); }
    catch (err) { setError(err instanceof ApiError && err.fields.password ? err.fields.password : errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <AuthShell>
      <h2>Mot de passe oublié</h2>
      {step === 'email' ? (
        <>
          <p className="muted" style={{ marginBottom: 24 }}>Nous t’enverrons un code à 6 chiffres, valable {CODE_MINUTES} minutes.</p>
          <form className="stack" onSubmit={request} noValidate>
            {error && <div className="alert error" role="alert">{error}</div>}
            <TextField label="Adresse e-mail" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} error={emailErr || undefined} />
            <Honeypot value={hp} onChange={setHp} />
            <Button type="submit" variant="primary" size="lg" loading={busy}>Recevoir un code</Button>
            <p className="small"><Button type="button" size="sm" onClick={() => setStep('code')} disabled={!email}>J’ai déjà un code</Button></p>
          </form>
        </>
      ) : (
        <form className="stack" onSubmit={reset} style={{ marginTop: 16 }}>
          {info && <div className="alert info" role="status">{info}</div>}
          {error && <div className="alert error" role="alert">{error}</div>}
          <TextField label="Adresse e-mail" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <CodeField value={code} onChange={setCode} />
          <PasswordField label="Nouveau mot de passe" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} hint="10 caractères minimum, avec majuscules, minuscules et un chiffre" />
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={code.length !== 6 || !password || !email}>Changer mon mot de passe</Button>
          <div className="row spread small"><Button type="button" size="sm" onClick={() => request()} disabled={left > 0 || !email || busy}>{left > 0 ? `Renvoyer le code (${left} s)` : 'Renvoyer le code'}</Button></div>
        </form>
      )}
      <p className="small" style={{ marginTop: 20 }}><Link to="/connexion">← Retour à la connexion</Link></p>
    </AuthShell>
  );
}

/** Ancienne adresse des liens de réinitialisation : ouvre directement la saisie du code. */
export function ResetPage() { return <ForgotPage startAtCode />; }

/** Double authentification : enrôlement (QR + secret) puis saisie du code à 6 chiffres. */
export function MfaPage() {
  const { me, refresh, logout } = useAuth();
  const nav = useNavigate();
  const enroll = !me?.mfa.enabled;
  const [setup, setSetup] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Production avec e-mails réels : le mot de passe seul ne suffit pas à enrôler un appareil, un code reçu par e-mail est d'abord demandé.
  const needMail = enroll && !!me?.mfa.enrollCode;
  const [mailCode, setMailCode] = useState('');
  const [mailBusy, setMailBusy] = useState(false);
  const [mailInfo, setMailInfo] = useState('');
  useEffect(() => { if (enroll && !needMail) api.post('/auth/mfa/setup').then(setSetup).catch((e) => setError(errMsg(e))); }, [enroll, needMail]);
  async function sendSetup(e: FormEvent) {
    e.preventDefault(); setMailBusy(true); setError('');
    try { setSetup(await api.post('/auth/mfa/setup', { code: mailCode })); }
    catch (err) { setError(errMsg(err)); setMailCode(''); } finally { setMailBusy(false); }
  }
  async function resendMail() {
    setError(''); setMailInfo('');
    try { await api.post('/auth/mfa/enroll-code'); setMailInfo('Un nouveau code vient d’être envoyé (un par minute).'); } catch (err) { setError(errMsg(err)); }
  }
  useEffect(() => { if (me?.mfa.verified || (me && !me.mfa.required)) nav('/', { replace: true }); }, [me, nav]);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.post('/auth/mfa/verify', { code }); await refresh(); nav('/', { replace: true }); }
    catch (err) { setError(errMsg(err)); setCode(''); } finally { setBusy(false); }
  }

  return (
    <AuthShell>
      <h2>{enroll ? 'Activer la double authentification' : 'Vérification en deux étapes'}</h2>
      <p className="muted" style={{ marginBottom: 20 }}>
        {enroll ? 'Ton rôle exige une double authentification. Scanne ce QR code avec une application d’authentification (Google Authenticator, Authy, 1Password…).' : 'Saisis le code à 6 chiffres affiché par ton application d’authentification.'}
      </p>
      {needMail && !setup && (
        <form className="stack" onSubmit={sendSetup} style={{ marginBottom: 18 }}>
          <p className="muted">Pour ta sécurité, un code d’activation vient d’être envoyé à l’adresse e-mail de ton compte. Saisis-le pour afficher le QR code.</p>
          {error && <div className="alert error" role="alert">{error}</div>}
          {mailInfo && <div className="alert" role="status">{mailInfo}</div>}
          <TextField label="Code reçu par e-mail" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={mailCode} onChange={(e) => setMailCode(e.target.value.replace(/\D/g, ''))} style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.4em', fontSize: '1.2rem', textAlign: 'center' }} autoFocus />
          <Button type="submit" variant="primary" size="lg" loading={mailBusy} disabled={mailCode.length !== 6}>Afficher le QR code</Button>
          <Button type="button" variant="ghost" onClick={() => void resendMail()}>Renvoyer le code</Button>
        </form>
      )}
      {enroll && setup && (
        <div className="stack" style={{ marginBottom: 18, alignItems: 'center' }}>
          <div style={{ width: 176, height: 176, background: '#fff', padding: 8, borderRadius: 12, border: '1px solid var(--border)' }} dangerouslySetInnerHTML={{ __html: setup.qrSvg }} />
          <details className="small muted"><summary style={{ cursor: 'pointer' }}>Saisie manuelle</summary><code style={{ wordBreak: 'break-all' }}>{setup.secret}</code></details>
        </div>
      )}
      {(!needMail || setup) && <form className="stack" onSubmit={submit}>
        {error && <div className="alert error" role="alert">{error}</div>}
        <TextField label="Code à 6 chiffres" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.4em', fontSize: '1.2rem', textAlign: 'center' }} autoFocus />
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={code.length !== 6}>{enroll ? 'Activer et continuer' : 'Vérifier'}</Button>
        <Button variant="ghost" onClick={() => logout().then(() => nav('/connexion'))}>Annuler et se déconnecter</Button>
      </form>}
      {needMail && !setup && <Button variant="ghost" onClick={() => logout().then(() => nav('/connexion'))}>Annuler et se déconnecter</Button>}
    </AuthShell>
  );
}

export function ConfirmEmailPage() {
  const [params] = useSearchParams();
  return <AuthShell><VerifyCodeForm initialEmail={params.get('email') ?? ''} /></AuthShell>;
}
