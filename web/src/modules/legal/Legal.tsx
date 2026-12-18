import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { setConsent, useConsent } from '../../lib/consent';
import { BrandMark } from '../../components/Brand';
import { Button, ErrorBox, ListSkeleton } from '../../components/ui';
import { useAuth } from '../../lib/auth';

interface LegalInfo {
  institution: string;
  legal: { publisher: string; representative: string; address: string; email: string; phone: string; host: string; dpo_email: string; notice: string };
  processing: { aiEnabled: boolean; aiProvider: string | null; pushEnabled: boolean; emailConfigured: boolean; retentionDays: { sessions: number; loginHistory: number; readNotifications: number; mail: number }; sessionDays: number; registrationDomain: string | null };
  updatedAt: string;
}
const useLegal = () => useQuery<LegalInfo>({ queryKey: ['legal'], queryFn: () => api.get('/site/legal'), staleTime: 5 * 60_000 });
const frDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** Valeur renseignée par l'établissement, ou mention explicite qu'elle ne l'est pas (rien n'est inventé). */
function Val({ v, mail }: { v: string; mail?: boolean }) {
  if (!v) return <em className="legal-missing">non renseigné (à compléter par l’éditeur)</em>;
  return mail ? <a href={`mailto:${v}`}>{v}</a> : <>{v}</>;
}

export function PublicHead() {
  const { me } = useAuth();
  return (
    <header className="public-head">
      <Link to={me ? '/' : '/connexion'} className="brand"><BrandMark />UniConnect</Link>
      <nav aria-label="Pages d’information" className="public-nav">
        <Link to="/confidentialite">Confidentialité</Link>
        <Link to="/conditions">Conditions</Link>
        <Link to="/cookies">Cookies</Link>
      </nav>
    </header>
  );
}

export function PublicPage({ title, children }: { title: string; children: ReactNode }) {
  const { me } = useAuth();
  return (
    <div className="public-page">
      <PublicHead />
      <main id="contenu" className="legal" tabIndex={-1}>
        <h1>{title}</h1>
        {children}
        <p className="legal-back"><Link className="btn btn-secondary" to={me ? '/' : '/connexion'}>{me ? 'Retour au tableau de bord' : 'Retour à la connexion'}</Link></p>
      </main>
    </div>
  );
}

function Loader({ children }: { children: (d: LegalInfo) => ReactNode }) {
  const q = useLegal();
  if (q.isLoading) return <ListSkeleton rows={3} />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  return <>{q.data.legal.notice ? <p className="alert info legal-notice" role="note">{q.data.legal.notice}</p> : null}{children(q.data)}</>;
}

export function PrivacyPage() {
  return (
    <PublicPage title="Politique de confidentialité">
      <Loader>{(d) => {
        const p = d.processing, L = d.legal;
        return (
          <>
            <p className="muted small">Dernière mise à jour : {frDate(d.updatedAt)}</p>
            <p>Cette page explique quelles données personnelles la plateforme UniConnect traite, pourquoi, combien de temps elles sont conservées et comment exercer vos droits. Elle décrit le fonctionnement réel de la plateforme.</p>

            <h2>1. Qui est responsable de vos données ?</h2>
            <p>Le responsable du traitement est l’établissement qui exploite cette plateforme :</p>
            <ul>
              <li>Organisme : <Val v={L.publisher || d.institution} /></li>
              <li>Représentant légal : <Val v={L.representative} /></li>
              <li>Adresse : <Val v={L.address} /></li>
              <li>Contact pour toute question sur vos données : <Val v={L.dpo_email || L.email} mail /></li>
            </ul>

            <h2>2. Quelles données sont traitées, et pourquoi ?</h2>
            <div className="legal-table" role="region" aria-label="Données traitées" tabIndex={0}>
              <table>
                <thead><tr><th scope="col">Données</th><th scope="col">Finalité</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Identité et rattachement : nom, prénom, adresse e-mail, matricule, filière, niveau, groupe, photo (facultative)</th><td>Créer votre compte, vous donner les bons accès et les bons contenus (cours, emploi du temps).</td></tr>
                  <tr><th scope="row">Mot de passe</th><td>Vous authentifier. Il n’est jamais conservé en clair : seule une empreinte irréversible (scrypt) est enregistrée.</td></tr>
                  <tr><th scope="row">Connexions : adresse IP, type de navigateur, date, réussite ou échec</th><td>Sécuriser les comptes (détection d’accès suspects, verrouillage après échecs répétés) et vous montrer vos sessions actives.</td></tr>
                  <tr><th scope="row">Vie universitaire : devoirs rendus, notes et résultats, présences, messages, demandes d’assistance, objets perdus, inscriptions aux événements, favoris, objectifs</th><td>Fournir les services de la plateforme et la gestion de la scolarité.</td></tr>
                  <tr><th scope="row">Marketplace : annonces, photos, numéro de téléphone et référence du paiement mobile money</th><td>Publier vos annonces et vérifier le paiement de l’activation du compte vendeur. Aucun code secret n’est demandé. Le numéro est effacé si le compte est supprimé.</td></tr>
                  <tr><th scope="row">Pointage de présence : adresse IP et empreinte technique de l’appareil au moment du pointage</th><td>Limiter les pointages frauduleux (un même appareil pour plusieurs étudiants).</td></tr>
                  <tr><th scope="row">Journal d’audit : actions sensibles (connexion, changement de droits, modification de notes…)</th><td>Sécurité et traçabilité. Ce journal est chaîné : toute altération est détectable.</td></tr>
                  <tr><th scope="row">Notifications : contenu des notifications, abonnement push de votre navigateur (si vous l’activez)</th><td>Vous prévenir des informations qui vous concernent.</td></tr>
                  <tr><th scope="row">Mesure d’audience : nombre de pages vues par jour et par section (facultatif, uniquement si vous l’acceptez)</th><td>Savoir quelles parties de la plateforme sont utilisées. Aucune adresse IP, aucun identifiant, aucun cookie : une visite ne peut pas être reliée à une personne.</td></tr>
                </tbody>
              </table>
            </div>

            <h2>3. Assistant intelligent</h2>
            {p.aiEnabled
              ? <p>L’assistant UniAssist est actuellement <strong>activé</strong> et s’appuie sur un service d’intelligence artificielle externe (fournisseur : {p.aiProvider}). Vos questions, et les documents que vous joignez, lui sont transmis pour produire une réponse. Ne saisissez pas d’informations très sensibles (santé, convictions) dans l’assistant. L’historique de vos conversations est enregistré dans votre compte et vous pouvez le supprimer.</p>
              : <p>L’assistant fonctionne actuellement en <strong>recherche documentaire interne</strong> : aucune de vos questions n’est transmise à un service d’intelligence artificielle externe. Si cela change, cette page sera mise à jour.</p>}

            <h2>4. Qui reçoit vos données ?</h2>
            <ul>
              <li>Le personnel habilité de l’établissement, selon son rôle (enseignants pour leurs cours, scolarité et administration pour leurs missions). Les droits sont contrôlés côté serveur.</li>
              <li>Les autres membres de la plateforme, uniquement pour ce que vous partagez (messages, groupes, profil visible).</li>
              <li>Des prestataires techniques : hébergeur (<Val v={L.host} />){p.emailConfigured ? ', service d’envoi de courriels' : ''}{p.aiEnabled ? ', fournisseur d’intelligence artificielle' : ''}{p.pushEnabled ? ', services de notification push des navigateurs (Google, Apple, Mozilla, Microsoft selon votre navigateur)' : ''}. Certains peuvent traiter des données hors de votre pays.</li>
            </ul>
            <p>Vos données ne sont ni vendues ni utilisées pour de la publicité.</p>

            <h2>5. Combien de temps ?</h2>
            <ul>
              <li>Compte et données de vie universitaire : tant que votre compte existe, puis selon les obligations de conservation de l’établissement.</li>
              <li>Sessions de connexion expirées : {p.retentionDays.sessions} jours. Historique de connexion : {p.retentionDays.loginHistory} jours. Notifications lues : {p.retentionDays.readNotifications} jours. Courriels envoyés : {p.retentionDays.mail} jours.</li>
              <li>Journal d’audit : conservé sans limite de durée, car son rôle est de prouver ce qui s’est passé.</li>
              <li>Mesure d’audience : compteurs anonymes sans date limite, puisqu’ils ne contiennent aucune donnée personnelle.</li>
            </ul>

            <h2>6. Vos droits</h2>
            <ul>
              <li><strong>Accès et copie :</strong> dans <Link to="/profil">Profil</Link>, « Télécharger mes données ».</li>
              <li><strong>Rectification :</strong> vous modifiez vous-même votre profil ; pour les informations de scolarité, contactez le secrétariat.</li>
              <li><strong>Suppression :</strong> dans <Link to="/profil">Profil</Link>, « Supprimer mon compte ». Votre identité est effacée ; les résultats académiques sont conservés sans lien nominatif, car l’établissement doit pouvoir justifier un résultat. Vos messages restent visibles sous la mention « Compte supprimé ».</li>
              <li><strong>Opposition, limitation, questions :</strong> écrivez à <Val v={L.dpo_email || L.email} mail />.</li>
              <li><strong>Réclamation :</strong> vous pouvez saisir l’autorité de protection des données de votre pays. En Côte d’Ivoire, il s’agit de l’ARTCI, qui applique la loi n° 2013-450 du 19 juin 2013 relative à la protection des données à caractère personnel.</li>
            </ul>

            <h2>7. Sécurité</h2>
            <p>Connexion chiffrée (HTTPS) en production, mots de passe protégés par scrypt, session par cookie inaccessible au JavaScript, double authentification obligatoire pour les administrateurs, limitation des tentatives, contrôle des droits côté serveur et journal d’audit. Aucun système n’est infaillible : en cas de violation de données, l’établissement s’engage à en informer les personnes concernées et l’autorité compétente dans les délais légaux.</p>

            <h2>8. Cookies</h2>
            <p>Le détail de ce qui est stocké dans votre navigateur et votre choix sur la mesure d’audience sont sur la page <Link to="/cookies">Cookies et mesure d’audience</Link>.</p>
          </>
        );
      }}</Loader>
    </PublicPage>
  );
}

export function TermsPage() {
  return (
    <PublicPage title="Conditions générales d’utilisation">
      <Loader>{(d) => {
        const L = d.legal;
        return (
          <>
            <p className="muted small">Dernière mise à jour : {frDate(d.updatedAt)}</p>
            <h2>1. Éditeur de la plateforme</h2>
            <ul>
              <li>Organisme : <Val v={L.publisher || d.institution} /></li>
              <li>Représentant légal : <Val v={L.representative} /></li>
              <li>Adresse : <Val v={L.address} /></li>
              <li>Contact : <Val v={L.email} mail />{L.phone ? <> · {L.phone}</> : null}</li>
              <li>Hébergeur : <Val v={L.host} /></li>
            </ul>

            <h2>2. Objet</h2>
            <p>UniConnect est la plateforme numérique de l’établissement : cours et devoirs, emploi du temps, messagerie, présences, annonces, démarches et assistant. Utiliser la plateforme vaut acceptation de ces conditions.</p>

            <h2>3. Comptes</h2>
            <ul>
              <li>Les étudiants créent leur compte (matricule facultatif, ajoutable plus tard){d.processing.registrationDomain ? <> et une adresse en @{d.processing.registrationDomain}</> : null}, puis confirment leur adresse e-mail par un code à 6 chiffres. Le personnel reçoit son compte de l’administration.</li>
              <li>Les informations fournies doivent être exactes. Votre compte est personnel : ne communiquez jamais votre mot de passe ni vos codes, et prévenez l’établissement si vous pensez qu’il a été compromis.</li>
              <li>Vos droits d’accès dépendent de votre rôle (étudiant, enseignant, scolarité, administrateur).</li>
            </ul>

            <h2>4. Usages attendus</h2>
            <p>Vous vous engagez à utiliser la plateforme dans un cadre universitaire et dans le respect de la loi. Sont notamment interdits : l’usurpation d’identité, le harcèlement, les propos haineux ou diffamatoires, la publication de contenus illicites ou de documents dont vous n’avez pas les droits, la fraude aux présences, toute tentative d’accéder à des données qui ne vous sont pas destinées ou de perturber le service, et l’envoi automatisé de requêtes.</p>

            <h2>5. Contenus</h2>
            <p>Vous restez responsable de ce que vous publiez (messages, devoirs, annonces, objets déclarés). L’établissement peut retirer un contenu contraire à ces conditions. Les supports de cours restent la propriété de leurs auteurs et sont réservés à un usage pédagogique personnel.</p>

            <h2>6. Assistant intelligent</h2>
            <p>Les réponses de l’assistant sont une aide : elles peuvent comporter des erreurs. Vérifiez toute information importante (dates, règlements, notes) auprès des sources officielles de l’établissement. L’usage de l’assistant est limité chaque jour ; le nombre de réponses restantes est affiché dans l’assistant.</p>

            <h2>7. Disponibilité</h2>
            <p>L’établissement s’efforce de maintenir la plateforme accessible, mais ne peut garantir l’absence d’interruption (maintenance, panne, réseau). Certaines pages restent consultables sans connexion une fois visitées.</p>

            <h2>8. Suspension</h2>
            <p>En cas de non-respect de ces conditions, l’établissement peut suspendre ou supprimer un compte, après en avoir informé la personne lorsque c’est possible.</p>

            <h2>9. Données personnelles</h2>
            <p>Le traitement de vos données est décrit dans la <Link to="/confidentialite">politique de confidentialité</Link> et la page <Link to="/cookies">Cookies</Link>.</p>

            <h2>10. Évolution et droit applicable</h2>
            <p>Ces conditions peuvent évoluer ; la date de mise à jour figure en haut de page et les changements importants sont annoncés dans la plateforme. Le droit applicable et le tribunal compétent sont ceux du lieu d’établissement de l’éditeur indiqué ci-dessus.</p>
          </>
        );
      }}</Loader>
    </PublicPage>
  );
}

export function CookiesPage() {
  const { consent, decided } = useConsent();
  const audience = consent?.audience === true;
  return (
    <PublicPage title="Cookies et mesure d’audience">
      <p className="muted small">Dernière mise à jour : {frDate('2026-11-26')}</p>
      <p>UniConnect n’utilise <strong>aucun cookie publicitaire</strong> et ne vous suit pas d’un site à l’autre. Voici tout ce qui est enregistré dans votre navigateur.</p>

      <h2>Votre choix</h2>
      <div className="card stack" id="preferences">
        <div className="row spread wrap">
          <div>
            <strong>Mesure d’audience (facultative)</strong>
            <p className="small muted" style={{ margin: '4px 0 0', maxWidth: '56ch' }}>Compte les pages vues par jour et par section. Aucune adresse IP, aucun identifiant, aucun cookie. Statut actuel : <strong>{!decided ? 'aucun choix enregistré (désactivée)' : audience ? 'acceptée' : 'refusée'}</strong>.</p>
          </div>
          <div className="row">
            <Button onClick={() => setConsent(false)} aria-pressed={decided && !audience}>Refuser</Button>
            <Button onClick={() => setConsent(true)} aria-pressed={audience}>Accepter</Button>
          </div>
        </div>
        <p className="small muted">Votre choix est conservé 6 mois dans ce navigateur, puis redemandé. Vous pouvez le changer ici à tout moment.</p>
      </div>

      <h2>Ce qui est strictement nécessaire (aucun consentement requis)</h2>
      <div className="legal-table" role="region" aria-label="Stockages nécessaires" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Nom</th><th scope="col">Type</th><th scope="col">À quoi ça sert</th><th scope="col">Durée</th></tr></thead>
          <tbody>
            <tr><th scope="row"><code>uc_session</code></th><td>Cookie</td><td>Vous garder connecté. Inaccessible au JavaScript (HttpOnly), jamais utilisé pour le suivi.</td><td>Session (7 jours par défaut ; 12 h pour les administrateurs)</td></tr>
            <tr><th scope="row"><code>uc-theme</code></th><td>Stockage local</td><td>Retient le thème clair ou sombre.</td><td>Jusqu’à effacement</td></tr>
            <tr><th scope="row"><code>uc-me</code>, <code>uc-offline-*</code></th><td>Stockage local</td><td>Copie de votre profil, de votre emploi du temps et des modifications en attente pour le mode hors connexion.</td><td>Jusqu’à déconnexion ou effacement</td></tr>
            <tr><th scope="row"><code>uc-device</code></th><td>Stockage local</td><td>Identifiant aléatoire de l’appareil, utilisé pour le pointage de présence.</td><td>Jusqu’à effacement</td></tr>
            <tr><th scope="row"><code>uc-assist-*</code>, <code>uc-mascot</code>, <code>uc-push</code></th><td>Stockage local</td><td>Vos préférences de l’assistant (langue, conversation en cours, mascotte) et l’état des notifications push.</td><td>Jusqu’à effacement</td></tr>
            <tr><th scope="row"><code>uc-consent</code></th><td>Stockage local</td><td>Mémorise votre choix ci-dessus.</td><td>6 mois</td></tr>
            <tr><th scope="row">Cache de l’application</th><td>Service worker</td><td>Charger l’application plus vite et sans réseau.</td><td>Jusqu’à mise à jour ou effacement</td></tr>
          </tbody>
        </table>
      </div>

      <h2>Mesure d’audience : comment ça marche</h2>
      <p>Si vous acceptez, votre navigateur envoie à notre propre serveur le nom de la section visitée (par exemple « /planning »). Le serveur ajoute 1 à un compteur du jour. Nous ne conservons ni votre adresse IP, ni votre navigateur, ni aucun identifiant : on ne peut donc pas compter des visiteurs distincts, seulement des pages vues. Aucun service tiers n’est utilisé. Si vous refusez, rien n’est envoyé.</p>

      <h2>Effacer ce qui est stocké</h2>
      <p>Depuis les réglages de votre navigateur, vous pouvez supprimer les cookies et les données de site. Dans <Link to="/hors-ligne">Mode hors connexion</Link>, « Appareil partagé » efface les données locales de l’application. Plus d’informations dans la <Link to="/confidentialite">politique de confidentialité</Link>.</p>
    </PublicPage>
  );
}
