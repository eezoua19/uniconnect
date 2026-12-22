import { Navigate, Route, Routes, useLocation } from 'react-router';
import { lazy, Suspense, useEffect, type ReactNode, type ComponentType } from 'react';
import { useAuth, hasSessionHint } from '../lib/auth';
import { LoginPage, RegisterPage, ForgotPage, ResetPage, MfaPage, ConfirmEmailPage } from '../modules/auth/AuthPages';
const L = (load: () => Promise<any>, name: string) => lazy(() => load().then((m) => ({ default: m[name] as ComponentType<any> })));
// Coquille et tableau de bord : chargés seulement une fois connecté, pour alléger la page de connexion (première page vue par un visiteur)
const Shell = L(() => import('./Shell'), 'Shell');
const Dashboard = L(() => import('../modules/dashboard/Dashboard'), 'Dashboard');
const PreRegisterPage = L(() => import('../modules/admissions/Admissions'), 'PreRegisterPage');
const PreRegisterStatusPage = L(() => import('../modules/admissions/Admissions'), 'PreRegisterStatusPage');
const AdmissionsAdminPage = L(() => import('../modules/admissions/Admissions'), 'AdmissionsAdminPage');
const LearnHome = L(() => import('../modules/learn/Learn'), 'LearnHome');
const CourseDetail = L(() => import('../modules/learn/Learn'), 'CourseDetail');
const AssignmentDetail = L(() => import('../modules/learn/Learn'), 'AssignmentDetail');
const LostHome = L(() => import('../modules/lost/Lost'), 'LostHome');
const LostDetail = L(() => import('../modules/lost/Lost'), 'LostDetail');
const CampusHome = L(() => import('../modules/campus/Campus'), 'CampusHome');
const AnnouncementDetail = L(() => import('../modules/campus/Campus'), 'AnnouncementDetail');
const ChatPage = L(() => import('../modules/chat/Chat'), 'ChatPage');
const PlanningPage = L(() => import('../modules/planning/Planning'), 'PlanningPage');
const GroupsHome = L(() => import('../modules/groups/Groups'), 'GroupsHome');
const GroupDetail = L(() => import('../modules/groups/Groups'), 'GroupDetail');
const AssistPage = L(() => import('../modules/assist/AssistWidget'), 'AssistPage');
const CampusMapPage = L(() => import('../modules/map/CampusMap'), 'CampusMapPage');
const StudentCardPage = L(() => import('../modules/id/StudentCard'), 'StudentCardPage');
const VerifyPage = L(() => import('../modules/id/StudentCard'), 'VerifyPage');
const StudentAttendance = L(() => import('../modules/attendance/Attendance'), 'StudentAttendance');
const TeacherAttendance = L(() => import('../modules/attendance/Attendance'), 'TeacherAttendance');
const SessionControl = L(() => import('../modules/attendance/Attendance'), 'SessionControl');
const GamesHome = L(() => import('../modules/games/GamesHome'), 'GamesHome');
const SoloPage = L(() => import('../modules/games/SoloGames'), 'SoloPage');
const LivePage = L(() => import('../modules/games/Live'), 'LivePage');
const TournamentsPage = L(() => import('../modules/games/Tournaments'), 'TournamentsPage');
const TournamentPage = L(() => import('../modules/games/Tournaments'), 'TournamentPage');
const ProgressPage = L(() => import('../modules/progress/Progress'), 'ProgressPage');
const EventsHome = L(() => import('../modules/events/Events'), 'EventsHome');
const EventDetail = L(() => import('../modules/events/Events'), 'EventDetail');
const OpportunitiesHome = L(() => import('../modules/opportunities/Opportunities'), 'OpportunitiesHome');
const OpportunityDetail = L(() => import('../modules/opportunities/Opportunities'), 'OpportunityDetail');
const SupportHome = L(() => import('../modules/support/Support'), 'SupportHome');
const NewTicket = L(() => import('../modules/support/Support'), 'NewTicket');
const TicketDetail = L(() => import('../modules/support/Support'), 'TicketDetail');
const ProfilePage = L(() => import('../modules/profile/Profile'), 'ProfilePage');
const OfflinePage = L(() => import('../modules/profile/Profile'), 'OfflinePage');
const AdminHome = L(() => import('../modules/admin/Admin'), 'AdminHome');
const SuperAdminHome = L(() => import('../modules/admin/SuperAdmin'), 'SuperAdminHome');
const AutomationPage = L(() => import('../modules/admin/Automation'), 'AutomationPage');
const PrivacyPage = L(() => import('../modules/legal/Legal'), 'PrivacyPage');
const TermsPage = L(() => import('../modules/legal/Legal'), 'TermsPage');
const CookiesPage = L(() => import('../modules/legal/Legal'), 'CookiesPage');
const FeedPage = L(() => import('../modules/community/Community'), 'FeedPage');
const PeoplePage = L(() => import('../modules/community/Community'), 'PeoplePage');
const PersonPage = L(() => import('../modules/community/Community'), 'PersonPage');
const MarketPage = L(() => import('../modules/market/Market'), 'MarketPage');
const SellPage = L(() => import('../modules/market/Market'), 'SellPage');
const ListingPage = L(() => import('../modules/market/Market'), 'ListingPage');
const MarketAdminPage = L(() => import('../modules/market/Market'), 'MarketAdminPage');
const SellerPage = L(() => import('../modules/market/Market'), 'SellerPage');
const ClubsPage = L(() => import('../modules/community/Community'), 'ClubsPage');
const ClubPage = L(() => import('../modules/community/Community'), 'ClubPage');
const HelpPage = L(() => import('../modules/community/Community'), 'HelpPage');
const NotFoundPage = L(() => import('../modules/legal/NotFound'), 'NotFoundPage');
import { Empty } from '../components/ui';
import { CookieBanner } from '../components/CookieBanner';
import { trackPage } from '../lib/consent';
import { AccentSync, BrandMark, BrandSync } from '../components/Brand';

function Splash() {
  return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}><div className="brand" style={{ color: 'var(--text)' }}><BrandMark />UniConnect</div></div>;
}

/** Garde de route : session complète requise (MFA validée pour les rôles sensibles) et permission éventuelle. */
function Guard({ children, perm }: { children: ReactNode; perm?: string }) {
  const { me, loading, can } = useAuth();
  const loc = useLocation();
  if (loading) return <Splash />;
  if (!me) return <Navigate to="/connexion" replace state={{ from: loc.pathname }} />;
  if (me.mfa.required && !me.mfa.verified) return <Navigate to="/mfa" replace />;
  if (perm && !can(perm)) return <Empty title="Accès non autorisé">Votre rôle ne donne pas accès à cette page.</Empty>;
  return <>{children}</>;
}

function Public({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  // Nouveau visiteur : le formulaire s'affiche tout de suite (sur une connexion lente, l'aller-retour de vérification de session
  // retardait la page de plusieurs secondes) ; si une session existe malgré tout, la redirection se fait dès la réponse.
  if (loading && hasSessionHint()) return <Splash />;
  if (me && (!me.mfa.required || me.mfa.verified)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Titre de l'onglet propre à chaque page (lecteurs d'écran, historique, favoris). */
const TITLES: Record<string, string> = {
  '': 'Tableau de bord', connexion: 'Connexion', inscription: 'Créer un compte', 'mot-de-passe-oublie': 'Mot de passe oublié', 'confirmer-email': 'Confirmer mon adresse', reinitialiser: 'Nouveau mot de passe', mfa: 'Double authentification',
  confidentialite: 'Politique de confidentialité', conditions: 'Conditions générales d’utilisation', cookies: 'Cookies et mesure d’audience',
  learn: 'Cours et devoirs', trouve: 'Objets trouvés', campus: 'Campus', chat: 'Messagerie', planning: 'Emploi du temps', groupes: 'Groupes', assistant: 'Assistant', carte: 'Carte du campus', 'carte-etudiant': 'Carte étudiante',
  communaute: 'Communauté', marketplace: 'Marketplace', presence: 'Présences', progression: 'Ma progression', jeux: 'Jeux', solo: 'Solo', live: 'À plusieurs', evenements: 'Événements', opportunites: 'Opportunités', support: 'Assistance', profil: 'Profil', 'hors-ligne': 'Mode hors connexion', admin: 'Administration', super: 'Super administration',
};
function PageEffects() {
  const { pathname } = useLocation();
  useEffect(() => {
    const t = TITLES[pathname.split('/')[1] ?? ''];
    document.title = t ? `${t} | UniConnect` : 'Page introuvable | UniConnect';
    trackPage(pathname);   // sans effet tant que la personne n'a pas accepté la mesure d'audience
  }, [pathname]);
  return null;
}

export function App() {
  const { me, loading } = useAuth();
  return (
    <Suspense fallback={<Splash />}>
    <BrandSync />
    <AccentSync />
    <PageEffects />
    <CookieBanner />
    <Routes>
      <Route path="/connexion" element={<Public><LoginPage /></Public>} />
      <Route path="/inscription" element={<Public><RegisterPage /></Public>} />
      <Route path="/confirmer-email" element={<ConfirmEmailPage />} />
      <Route path="/pre-inscription" element={<PreRegisterPage />} />
      <Route path="/pre-inscription/suivi" element={<PreRegisterStatusPage />} />
      <Route path="/mot-de-passe-oublie" element={<Public><ForgotPage /></Public>} />
      <Route path="/reinitialiser" element={<ResetPage />} />
      <Route path="/mfa" element={loading ? <Splash /> : me ? <MfaPage /> : <Navigate to="/connexion" replace />} />
      <Route path="/verifier/:token" element={<VerifyPage />} />
      <Route path="/confidentialite" element={<PrivacyPage />} />
      <Route path="/conditions" element={<TermsPage />} />
      <Route path="/cookies" element={<CookiesPage />} />

      <Route element={<Guard><Shell /></Guard>}>
        <Route index element={<Dashboard />} />
        <Route path="learn" element={<Guard perm="learn.read"><LearnHome /></Guard>} />
        <Route path="learn/devoirs" element={<Guard perm="learn.read"><LearnHome /></Guard>} />
        <Route path="learn/cours/:id" element={<Guard perm="learn.read"><CourseDetail /></Guard>} />
        <Route path="learn/devoirs/:id" element={<Guard perm="learn.read"><AssignmentDetail /></Guard>} />
        <Route path="trouve" element={<Guard perm="lost.declare"><LostHome /></Guard>} />
        <Route path="trouve/:id" element={<Guard perm="lost.declare"><LostDetail /></Guard>} />
        <Route path="campus" element={<Guard perm="campus.read"><CampusHome /></Guard>} />
        <Route path="campus/:id" element={<Guard perm="campus.read"><AnnouncementDetail /></Guard>} />
        <Route path="chat" element={<Guard perm="chat.use"><ChatPage /></Guard>} />
        <Route path="chat/:id" element={<Guard perm="chat.use"><ChatPage /></Guard>} />
        <Route path="planning" element={<Guard perm="planning.read"><PlanningPage /></Guard>} />
        <Route path="groupes" element={<Guard perm="groups.use"><GroupsHome /></Guard>} />
        <Route path="groupes/:id" element={<Guard perm="groups.use"><GroupDetail /></Guard>} />
        <Route path="assistant" element={<Guard perm="assist.use"><AssistPage /></Guard>} />
        <Route path="carte" element={<Guard perm="map.read"><CampusMapPage /></Guard>} />
        <Route path="carte-etudiant" element={<Guard perm="id.own"><StudentCardPage /></Guard>} />
        <Route path="presence" element={<Guard perm="attendance.check_in"><StudentAttendance /></Guard>} />
        <Route path="presence/enseignant" element={<Guard perm="attendance.manage"><TeacherAttendance /></Guard>} />
        <Route path="presence/enseignant/:id" element={<Guard perm="attendance.manage"><SessionControl /></Guard>} />
        <Route path="jeux" element={<Guard perm="games.play"><GamesHome /></Guard>} />
        <Route path="jeux/solo/:game" element={<Guard perm="games.play"><SoloPage /></Guard>} />
        <Route path="jeux/live/:mode" element={<Guard perm="games.play"><LivePage /></Guard>} />
        <Route path="jeux/tournois" element={<Guard perm="games.play"><TournamentsPage /></Guard>} />
        <Route path="jeux/tournois/:id" element={<Guard perm="games.play"><TournamentPage /></Guard>} />
        <Route path="progression" element={<Guard perm="progress.own"><ProgressPage /></Guard>} />
        <Route path="evenements" element={<Guard perm="events.read"><EventsHome /></Guard>} />
        <Route path="evenements/:id" element={<Guard perm="events.read"><EventDetail /></Guard>} />
        <Route path="opportunites" element={<Guard perm="opportunities.read"><OpportunitiesHome /></Guard>} />
        <Route path="opportunites/:id" element={<Guard perm="opportunities.read"><OpportunityDetail /></Guard>} />
        <Route path="support" element={<Guard perm="support.create"><SupportHome /></Guard>} />
        <Route path="support/nouveau" element={<Guard perm="support.create"><NewTicket /></Guard>} />
        <Route path="support/:id" element={<Guard perm="support.create"><TicketDetail /></Guard>} />
        <Route path="marketplace" element={<Guard perm="market.use"><MarketPage /></Guard>} />
        <Route path="marketplace/vendre" element={<Guard perm="market.use"><SellPage /></Guard>} />
        <Route path="marketplace/admin" element={<Guard perm="market.manage"><MarketAdminPage /></Guard>} />
        <Route path="marketplace/vendeur/:id" element={<Guard perm="market.use"><SellerPage /></Guard>} />
        <Route path="marketplace/:id" element={<Guard perm="market.use"><ListingPage /></Guard>} />
        <Route path="communaute/fil" element={<Guard perm="social.use"><FeedPage /></Guard>} />
        <Route path="communaute" element={<Guard perm="social.use"><PeoplePage /></Guard>} />
        <Route path="communaute/profil/:id" element={<Guard perm="social.use"><PersonPage /></Guard>} />
        <Route path="communaute/clubs" element={<Guard perm="social.use"><ClubsPage /></Guard>} />
        <Route path="communaute/clubs/:id" element={<Guard perm="social.use"><ClubPage /></Guard>} />
        <Route path="communaute/entraide" element={<Guard perm="social.use"><HelpPage /></Guard>} />
        <Route path="profil" element={<ProfilePage />} />
        <Route path="hors-ligne" element={<OfflinePage />} />
        <Route path="admin" element={<Guard perm="users.read"><AdminHome /></Guard>} />
        <Route path="admin/gestion" element={<Guard perm="support.handle"><SupportHome staff /></Guard>} />
        <Route path="admin/pre-inscriptions" element={<Guard perm="admissions.manage"><AdmissionsAdminPage /></Guard>} />
        <Route path="admin/automatisations" element={<Guard perm="automation.manage"><AutomationPage /></Guard>} />
        <Route path="super" element={<Guard perm="roles.manage"><SuperAdminHome /></Guard>} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
    </Suspense>
  );
}
