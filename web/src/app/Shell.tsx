import { LegalLinks } from '../components/LegalLinks';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useIsFetching, useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { api, qs, relative } from '../lib/api';
import { useAuth } from '../lib/auth';
import { I } from '../components/icons';
import { DndButton } from '../components/DndButton';
import { PersonLayer } from '../components/Person';
import { useViewedFile } from '../components/fileStore';
import { Avatar, Button, Empty, ListSkeleton } from '../components/ui';
import { effectiveDark, setTheme, useDisplay } from '../lib/display';
const GroupCallLayer = lazy(() => import('../modules/chat/GroupCallLayer').then((m) => ({ default: m.GroupCallLayer })));
const FileLayer = lazy(() => import('../components/FileViewer'));
const CallLayer = lazy(() => import('../modules/chat/CallLayer').then((m) => ({ default: m.CallLayer })));
const AssistWidget = lazy(() => import('../modules/assist/AssistWidget').then((m) => ({ default: m.AssistWidget })));
import { Onboarding } from './Onboarding';
import { BiometricPrompt } from './BiometricPrompt';
import { useOnline, getQueue, flushQueue } from '../lib/offline';
import { flushPending, loadPending } from '../lib/offlineSubmit';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { resyncPush } from '../lib/push';
import { BrandMark, DemoBadge } from '../components/Brand';

interface NavItem { to: string; label: string; icon: keyof typeof I; perm?: string; end?: boolean }

const NAV: { title: string; items: NavItem[] }[] = [
  { title: 'Mon espace', items: [
    { to: '/', label: 'Tableau de bord', icon: 'home', end: true },
    { to: '/planning', label: 'Emploi du temps', icon: 'calendar', perm: 'planning.read' },
    { to: '/progression', label: 'Ma progression', icon: 'trend', perm: 'progress.own' },
    { to: '/carte-etudiant', label: 'Carte étudiante', icon: 'id', perm: 'id.own' },
  ] },
  { title: 'Apprendre', items: [
    { to: '/learn', label: 'Cours et devoirs', icon: 'book', perm: 'learn.read' },
    { to: '/presence', label: 'Présences', icon: 'qr', perm: 'attendance.check_in' },
    { to: '/presence/enseignant', label: 'Présences (séances)', icon: 'qr', perm: 'attendance.manage' },
    { to: '/groupes', label: 'Groupes de travail', icon: 'users', perm: 'groups.use' },
    { to: '/jeux', label: 'Jeux', icon: 'gamepad', perm: 'games.play' },
  ] },
  { title: 'Communauté', items: [
    { to: '/communaute/fil', label: 'Fil du campus', icon: 'list', perm: 'social.use' },
    { to: '/communaute', label: 'Camarades', icon: 'users', perm: 'social.use' },
    { to: '/communaute/clubs', label: 'Clubs', icon: 'star', perm: 'social.use' },
    { to: '/communaute/entraide', label: 'Entraide', icon: 'lifebuoy', perm: 'social.use' },
    { to: '/marketplace', label: 'Marketplace', icon: 'shop', perm: 'market.use' },
    { to: '/chat', label: 'Messagerie', icon: 'chat', perm: 'chat.use' },
    { to: '/campus', label: 'Campus', icon: 'megaphone', perm: 'campus.read' },
    { to: '/evenements', label: 'Événements', icon: 'ticket', perm: 'events.read' },
    { to: '/trouve', label: 'Objets perdus', icon: 'box', perm: 'lost.declare' },
    { to: '/opportunites', label: 'Opportunités', icon: 'briefcase', perm: 'opportunities.read' },
    { to: '/carte', label: 'Carte du campus', icon: 'map', perm: 'map.read' },
  ] },
  { title: 'Services', items: [
    { to: '/support', label: 'Assistance', icon: 'lifebuoy', perm: 'support.create' },
    { to: '/assistant', label: 'UniAssist', icon: 'sparkle', perm: 'assist.use' },
  ] },
  { title: 'Administration', items: [
    { to: '/admin', label: 'Administration', icon: 'shield', perm: 'users.read' },
    { to: '/admin/gestion', label: 'Gestion des services', icon: 'cog', perm: 'support.handle' },
    { to: '/admin/pre-inscriptions', label: 'Pré-inscriptions', icon: 'users', perm: 'admissions.manage' },
    { to: '/admin/automatisations', label: 'Automatisations', icon: 'sparkle', perm: 'automation.manage' },
    { to: '/super', label: 'Super administration', icon: 'lock', perm: 'roles.manage' },
  ] },
];

const TABS: { to: string; label: string; icon: keyof typeof I; perm?: string; end?: boolean }[] = [
  { to: '/', label: 'Accueil', icon: 'home', end: true },
  { to: '/planning', label: 'Planning', icon: 'calendar', perm: 'planning.read' },
  { to: '/learn', label: 'Cours', icon: 'book', perm: 'learn.read' },
  { to: '/chat', label: 'Messages', icon: 'chat', perm: 'chat.use' },
  { to: '/admin', label: 'Admin', icon: 'shield', perm: 'users.read' },
  { to: '/campus', label: 'Campus', icon: 'megaphone', perm: 'campus.read' },
];

function TabBar({ items, unreadChat, onMenu, menuOpen }: { items: typeof TABS; unreadChat: number; onMenu: () => void; menuOpen: boolean }) {
  return (
    <nav className="tabbar" aria-label="Accès rapide">
      {items.map((t) => {
        const Icon = I[t.icon];
        return (
          <NavLink key={t.to} to={t.to} end={t.end ?? t.to === '/admin'} className={({ isActive }) => `tab-link ${isActive ? 'active' : ''}`}>
            <span className="tab-ico"><Icon size={20} />{t.to === '/chat' && unreadChat > 0 && <span className="tab-badge" key={unreadChat}>{unreadChat}</span>}</span>
            <span>{t.label}</span>
          </NavLink>
        );
      })}
      <button type="button" className={`tab-link ${menuOpen ? 'active' : ''}`} aria-expanded={menuOpen} onClick={onMenu}><span className="tab-ico"><I.menu size={20} /></span><span>Menu</span></button>
    </nav>
  );
}

/** Fine barre animée en haut de l'écran pendant le premier chargement de données (pas pour les rafraîchissements en tâche de fond). */
function TopProgress() {
  const n = useIsFetching({ predicate: (q) => q.state.data === undefined });
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setOn(n > 0), n > 0 ? 180 : 260);
    return () => { window.clearTimeout(t); };
  }, [n]);
  return <div className={`top-progress ${on ? 'on' : ''}`} aria-hidden="true" />;
}

export function Shell() {
  const { me, can, logout } = useAuth();
  const viewed = useViewedFile();
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const online = useOnline();
  const [menu, setMenu] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const indRef = useRef<HTMLSpanElement>(null);
  const firstLoad = useRef(true);
  // SPA : à chaque changement de page, le focus passe au contenu pour que les lecteurs d'écran annoncent la nouvelle page
  // Tâches de fond différées : elles ne doivent pas se disputer le processeur avec l'affichage et les premiers clics
  useEffect(() => {
    const id = window.setTimeout(() => { void resyncPush(); }, 4000);
    return () => { window.clearTimeout(id); };
  }, []);
  useEffect(() => { if (firstLoad.current) { firstLoad.current = false; return; } mainRef.current?.focus({ preventScroll: true }); }, [loc.pathname]);
  const display = useDisplay();
  const dark = effectiveDark(display);
  // groupes de la barre latérale repliés par la personne (mémorisés sur cet appareil)
  const [closed, setClosed] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('uc-nav-closed') ?? '[]'); } catch { return []; } });
  useEffect(() => { try { localStorage.setItem('uc-nav-closed', JSON.stringify(closed)); } catch { /* stockage indisponible */ } }, [closed]);
  // UniOffline : précharge en tâche de fond les pages utilisables sans réseau (le service worker les met alors en cache)
  useEffect(() => {
    if (!navigator.onLine) return;
    const warm = () => { void import('../modules/planning/Planning'); void import('../modules/profile/Profile'); };
    // 8 s après l'affichage, et seulement quand le navigateur est inactif : analyser ces deux modules pendant les premières
    // interactions les ferait saccader. Le mode hors connexion a ses pages bien avant que quelqu'un coupe le réseau.
    let idle: number | undefined;
    const t = window.setTimeout(() => {
      const ric = (window as any).requestIdleCallback as undefined | ((f: () => void) => number);
      if (ric) idle = ric(warm); else warm();
    }, 8000);
    return () => { window.clearTimeout(t); if (idle !== undefined) (window as any).cancelIdleCallback?.(idle); };
  }, []);
  useEffect(() => { setMenu(false); }, [loc.pathname]);
  useEffect(() => {
    if (!menu) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [menu]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const unread = useQuery({ queryKey: ['notifications', 'count'], queryFn: () => api.get('/notifications/unread-count'), refetchInterval: 60_000 });
  const chatUnread = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/dashboard'), select: (d: any) => d.unreadMessages as number, enabled: can('chat.use'), refetchInterval: 60_000 });

  // L'indicateur de page active glisse d'un lien à l'autre (position mesurée, recalculée à chaque changement de page, de groupe ou de taille)
  useEffect(() => {
    const place = () => {
      const nav = navRef.current, ind = indRef.current;
      const link = nav?.querySelector<HTMLElement>('.nav-link.active');
      if (!nav || !ind) return;
      if (!link || link.offsetParent === null) { ind.style.setProperty('--no', '0'); return; }
      ind.style.setProperty('--ny', `${link.offsetTop + (link.offsetHeight - 22) / 2}px`);
      ind.style.setProperty('--no', '1');
    };
    // Mesure APRÈS le premier affichage : la lire plus tôt obligerait le navigateur à calculer toute la mise en page d'un coup
    // (mesuré : 200 ms de blocage sur un téléphone modeste). Un second passage suit l'animation de repli des groupes.
    const ric = (window as any).requestIdleCallback as undefined | ((f: () => void, o?: { timeout: number }) => number);
    const idle = ric ? ric(place, { timeout: 1500 }) : window.setTimeout(place, 150);
    const t = window.setTimeout(place, 420);
    window.addEventListener('resize', place);
    return () => { if (ric) (window as any).cancelIdleCallback?.(idle); else window.clearTimeout(idle); window.clearTimeout(t); window.removeEventListener('resize', place); };
  }, [loc.pathname, closed, me?.primaryRole]);

  // Barre d'accès rapide sur téléphone : les quatre pages les plus utiles pour ce rôle, puis « Menu »
  const tabItems = useMemo(() => TABS.filter((t) => !t.perm || can(t.perm)).slice(0, 4), [can]);
  const isStudent = !!me?.roles.includes('student');
  const groups = useMemo(() => NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.perm || can(i.perm)).map((i) => (i.to === '/communaute' && !isStudent ? { ...i, label: 'Annuaire' } : i)) })).filter((g) => g.items.length), [can, isStudent]);

  return (
    <div className="app">
      <a href="#contenu" className="skip-link">Aller au contenu</a>
      {menu && <div className="scrim" onClick={() => setMenu(false)} aria-hidden />}
      <aside className={`sidebar ${menu ? 'open' : ''}`} aria-label="Navigation principale">
        <NavLink to="/" className="brand"><BrandMark />UniConnect</NavLink>
        <nav ref={navRef} className="side-nav">
          <span className="nav-indicator" ref={indRef} aria-hidden="true" />
          {groups.map((g) => {
            const hasActive = g.items.some((it) => it.to === '/' ? loc.pathname === '/' : loc.pathname === it.to || loc.pathname.startsWith(it.to + '/'));
            const isClosed = closed.includes(g.title) && !hasActive;
            return (
              <div className={`nav-group ${isClosed ? 'is-closed' : ''}`} key={g.title}>
                <button type="button" className="nav-title nav-toggle" aria-expanded={!isClosed} onClick={() => setClosed((c) => (c.includes(g.title) ? c.filter((t) => t !== g.title) : [...c, g.title]))}>
                  <span>{g.title}</span><I.chevR size={12} />
                </button>
                <div className="nav-items" inert={isClosed ? true : undefined}><div>
                  {g.items.map((it) => {
                    const Icon = I[it.icon];
                    return (
                      <NavLink key={it.to} to={it.to} end={it.end ?? ['/presence', '/admin', '/communaute'].includes(it.to)} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                        <Icon /> {it.label}
                        {it.to === '/chat' && !!chatUnread.data && <span className="nav-count" key={chatUnread.data}>{chatUnread.data}</span>}
                      </NavLink>
                    );
                  })}
                </div></div>
              </div>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <LegalLinks />
          <div className="row" style={{ padding: '10px', borderTop: '1px solid var(--border)' }}>
            <Avatar first={me?.user.first_name} last={me?.user.last_name} fileId={me?.user.avatar_file_id} />
            <div className="grow" style={{ lineHeight: 1.3 }}>
              <div style={{ color: 'var(--text)', fontWeight: 600, fontSize: '0.88rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{me?.user.first_name} {me?.user.last_name}</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-faint)' }}>{roleLabel(me?.primaryRole)}</div>
            </div>
          </div>
        </div>
      </aside>

      <div className="main">
        {!online && <div className="offline-bar" role="status"><I.wifiOff size={16} /> Vous êtes hors connexion — les données affichées peuvent être périmées.</div>}
        <header className="topbar">
          <Button variant="ghost" icon className="menu-btn" aria-label={menu ? 'Fermer le menu' : 'Ouvrir le menu'} aria-expanded={menu} onClick={() => setMenu((m) => !m)}><I.menu /></Button>
          <button className="search-trigger" onClick={() => setSearchOpen(true)} aria-label="Rechercher cours, annonces, personnes… Ctrl K"><I.search size={16} /><span>Rechercher cours, annonces, personnes…</span><span className="kbd">Ctrl K</span></button>
          <div className="grow" />
          <DemoBadge />
          <Button variant="ghost" icon className="theme-btn" aria-label={dark ? 'Thème clair' : 'Thème sombre'} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTheme(dark ? 'light' : 'dark', { x: r.left + r.width / 2, y: r.top + r.height / 2 }); }}><span className="theme-icon" key={dark ? 'sun' : 'moon'}>{dark ? <I.sun /> : <I.moon />}</span></Button>
          <DndButton />
          <NotificationBell count={unread.data?.unread ?? 0} />
          <ProfileMenu onLogout={async () => {
            // Ne jamais perdre silencieusement des modifications faites hors connexion
            if (getQueue().length) {
              try { if (navigator.onLine) await flushQueue(); } catch { /* réseau instable : on demande confirmation ci-dessous */ }
              if (getQueue().length && !confirm('Des modifications faites hors connexion ne sont pas encore synchronisées. Se déconnecter les supprimera définitivement. Continuer ?')) return;
            }
            await loadPending();
            const left = (await flushPending()).kept;
            if (left && !confirm(`${left} devoir(s) préparé(s) sans réseau n’ont pas encore été envoyés. Se déconnecter les supprimera définitivement de cet appareil. Continuer ?`)) return;
            try { await logout(); } finally { nav('/connexion', { replace: true }); }
          }} />
        </header>
        <main id="contenu" ref={mainRef} className="page page-enter" key={loc.pathname} tabIndex={-1}><ErrorBoundary><Suspense fallback={<ListSkeleton rows={4} />}><Outlet /></Suspense></ErrorBoundary></main>
      </div>
      <TabBar items={tabItems} unreadChat={chatUnread.data ?? 0} onMenu={() => setMenu((m) => !m)} menuOpen={menu} />
      <TopProgress />

      {searchOpen && <GlobalSearch onClose={() => setSearchOpen(false)} />}
      <PersonLayer />
      {viewed && <Suspense fallback={null}><FileLayer /></Suspense>}
      {can('chat.use') && <Suspense fallback={null}><CallLayer /><GroupCallLayer /></Suspense>}
      {can('assist.use') && <Suspense fallback={null}><AssistWidget /></Suspense>}
      {me && me.user.onboarded_at && <BiometricPrompt />}
      {me && !me.user.onboarded_at && <Onboarding onDone={() => qc.invalidateQueries({ queryKey: ['me'] })} />}
    </div>
  );
}

export const roleLabel = (r?: string) => ({ student: 'Étudiant', teacher: 'Enseignant', secretary: 'Secrétariat de département', communication: 'Service communication', officer: 'Responsable administratif', admin: 'Administrateur', superadmin: 'Super administrateur' } as Record<string, string>)[r ?? ''] ?? '';

function useClickOutside(ref: React.RefObject<HTMLElement | null>, fn: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) fn(); };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && fn();
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [ref, fn]);
}

function NotificationBell({ count }: { count: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const qc = useQueryClient();
  useClickOutside(ref, () => setOpen(false));
  // Ouverture depuis la tuile « Notifications » du tableau de bord
  useEffect(() => {
    const openIt = () => { setOpen(true); };
    window.addEventListener('uc:open-notifications', openIt);
    return () => window.removeEventListener('uc:open-notifications', openIt);
  }, []);
  const list = useQuery({ queryKey: ['notifications', 'list'], queryFn: () => api.get('/notifications?limit=12'), enabled: open });
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const readOne = useMutation({ mutationFn: (id: number) => api.post(`/notifications/${id}/read`), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <Button variant="ghost" icon aria-label={`Notifications${count ? `, ${count} non lues` : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <I.bell />{count > 0 && <span className="notif-dot" key={count}>{count > 99 ? '99+' : count}</span>}
      </Button>
      {open && (
        <div className="dropdown" style={{ width: 380 }} role="menu">
          <div className="row spread" style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
            <h4>Notifications</h4>
            <Button size="sm" variant="ghost" onClick={() => readAll.mutate()} disabled={!count}>Tout marquer comme lu</Button>
          </div>
          <div style={{ maxHeight: 420, overflowY: 'auto' }}>
            {list.data?.notifications.length === 0 && <Empty title="Rien de nouveau" icon={<I.bell size={32} />}>Vos notifications apparaîtront ici.</Empty>}
            {list.data?.notifications.map((n: any) => (
              <button key={n.id} className="dropdown-item" style={{ alignItems: 'flex-start', background: n.read_at ? undefined : 'var(--accent-50)' }}
                onClick={() => { if (!n.read_at) readOne.mutate(n.id); setOpen(false); if (n.link) nav(n.link); }}>
                <span style={{ width: 8, height: 8, borderRadius: 4, marginTop: 7, flex: 'none', background: n.read_at ? 'transparent' : n.priority === 'high' ? 'var(--danger-500)' : 'var(--accent-600)' }} />
                <span className="grow"><strong style={{ fontWeight: 600 }}>{n.priority === 'high' && <span className="badge danger" style={{ marginRight: 6 }}>Urgent</span>}{n.title}</strong>{n.body && <span className="muted small" style={{ display: 'block' }}>{n.body}</span>}<span className="faint small">{relative(n.created_at)}</span></span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ProfileMenu({ onLogout }: { onLogout: () => void }) {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false));
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button className="btn btn-ghost btn-icon" aria-label={`Menu du profil ${`${me?.user.first_name?.[0] ?? ''}${me?.user.last_name?.[0] ?? ''}`.toUpperCase()}`.trim()} aria-expanded={open} onClick={() => setOpen(!open)}><Avatar first={me?.user.first_name} last={me?.user.last_name} fileId={me?.user.avatar_file_id} /></button>
      {open && (
        <div className="dropdown" role="menu" style={{ minWidth: 260 }}>
          <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
            <strong>{me?.user.first_name} {me?.user.last_name}</strong>
            <div className="small muted">{me?.user.email}</div>
            {me?.user.program_code && <div className="small faint">{me.user.program_code} · {me.user.level_code}{me.user.group_name ? ` · ${me.user.group_name}` : ''}</div>}
          </div>
          <NavLink className="dropdown-item" role="menuitem" to="/profil" onClick={() => setOpen(false)}><I.cog size={16} /> Profil et sécurité</NavLink>
          <NavLink className="dropdown-item" role="menuitem" to="/hors-ligne" onClick={() => setOpen(false)}><I.wifiOff size={16} /> Mode hors connexion</NavLink>
          <button className="dropdown-item" role="menuitem" onClick={onLogout}><I.logout size={16} /> Se déconnecter</button>
        </div>
      )}
    </div>
  );
}

const TYPE_LABEL: Record<string, string> = { course: 'Cours', resource: 'Document', assignment: 'Devoir', announcement: 'Annonce', event: 'Événement', planning: 'Planning', group: 'Groupe', lost: 'Objet', opportunity: 'Opportunité', service: 'Service', place: 'Lieu', user: 'Personne' };

function GlobalSearch({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [active, setActive] = useState(0);
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  const res = useQuery({ queryKey: ['search', debounced], queryFn: () => api.get(`/search${qs({ q: debounced })}`), enabled: debounced.length >= 2, placeholderData: (p) => p });
  const hits: any[] = res.data?.hits ?? [];
  useEffect(() => { setActive(0); }, [debounced]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const go = (h: any) => { onClose(); nav(h.link); };
  return (
    <div className="search-overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-panel" role="dialog" aria-modal="true" aria-label="Recherche globale">
        <input autoFocus placeholder="Rechercher dans tout UniConnect…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Terme recherché"
          onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); } else if (e.key === 'Enter' && hits[active]) go(hits[active]); }} />
        <div className="search-results" role="listbox">
          {debounced.length < 2 && <div className="empty small">Tapez au moins 2 caractères. Les résultats respectent vos droits d’accès.</div>}
          {debounced.length >= 2 && !res.isFetching && hits.length === 0 && <div className="empty small">Aucun résultat pour « {debounced} ».</div>}
          {hits.map((h, i) => (
            <a key={`${h.type}-${h.id}`} href={h.link} role="option" aria-selected={i === active} className={`search-hit ${i === active ? 'is-active' : ''}`} onMouseEnter={() => setActive(i)} onClick={(e) => { e.preventDefault(); go(h); }}>
              <div className="row"><span className="badge accent">{TYPE_LABEL[h.type] ?? h.type}</span><span className="t">{h.title}</span></div>
              {(h.meta || h.snippet) && <div className="m">{h.meta}{h.meta && h.snippet ? ' — ' : ''}{h.snippet?.slice(0, 110)}</div>}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
