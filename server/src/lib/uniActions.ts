import { can, type AuthUser } from './auth.ts';

/**
 * Actions qu'Uni peut PROPOSER (jamais exécuter seul). Le serveur ne renvoie que des clés d'une liste fermée, vérifiées contre les
 * droits de l'utilisateur ; les chemins d'URL sont construits côté interface à partir de ces clés (le modèle ne fournit jamais d'URL).
 * Rien n'est exécuté sans un clic de l'utilisateur, et aucune action ne supprime ni n'envoie quoi que ce soit.
 */
export const UNI_PAGES: Record<string, { label: string; perm: string | null }> = {
  dashboard: { label: 'Tableau de bord', perm: null },
  planning: { label: 'Emploi du temps', perm: 'planning.read' },
  learn: { label: 'Cours et devoirs', perm: 'learn.read' },
  assignments: { label: 'Mes devoirs', perm: 'learn.read' },
  chat: { label: 'Messagerie', perm: 'chat.use' },
  campus: { label: 'Annonces du campus', perm: 'campus.read' },
  events: { label: 'Événements', perm: 'events.read' },
  lost: { label: 'Objets perdus', perm: 'lost.declare' },
  opportunities: { label: 'Opportunités', perm: 'opportunities.read' },
  map: { label: 'Carte du campus', perm: 'map.read' },
  card: { label: 'Carte étudiante', perm: 'id.own' },
  attendance: { label: 'Présences', perm: 'attendance.check_in' },
  progress: { label: 'Ma progression', perm: 'progress.own' },
  support: { label: 'Assistance', perm: 'support.create' },
  groups: { label: 'Groupes de travail', perm: 'groups.use' },
  profile: { label: 'Profil et sécurité', perm: null },
};

/** Éléments que la mascotte sait montrer (attributs data-uni de l'interface), par page. */
export const UNI_ANCHORS: Record<string, string> = {
  'planning-actions': 'planning', 'learn-courses': 'learn', 'support-new': 'support', 'lost-declare': 'lost',
  'card-qr': 'card', 'chat-new': 'chat', 'events-list': 'events', 'attendance-checkin': 'attendance',
};
const DEFAULT_ANCHOR: Record<string, string> = { planning: 'planning-actions', learn: 'learn-courses', support: 'support-new', lost: 'lost-declare', card: 'card-qr', chat: 'chat-new', events: 'events-list', attendance: 'attendance-checkin' };

export type UniAction =
  | { type: 'navigate'; page: string; label: string; anchor?: string }
  | { type: 'ticket'; label: string; subject: string; description: string }
  | { type: 'lost'; label: string; kind: 'lost' | 'found'; title: string; location: string };

const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const allowed = (user: AuthUser, page: string) => {
  const p = UNI_PAGES[page];
  return !!p && (!p.perm || can(user, p.perm));
};

export const TOOL_DECLARATIONS = [{
  functionDeclarations: [
    {
      name: 'go_to', description: "Propose à l'utilisateur d'être emmené vers une page de la plateforme (il devra confirmer). À utiliser quand il demande d'aller quelque part, ou de montrer où se trouve une fonction.",
      parameters: { type: 'OBJECT', properties: { page: { type: 'STRING', enum: Object.keys(UNI_PAGES) }, anchor: { type: 'STRING', enum: Object.keys(UNI_ANCHORS), description: 'élément à montrer sur cette page (facultatif)' } }, required: ['page'] },
    },
    {
      name: 'prepare_ticket', description: "Prépare (sans l'envoyer) une demande d'assistance pré-remplie : l'utilisateur relira et enverra lui-même.",
      parameters: { type: 'OBJECT', properties: { subject: { type: 'STRING', description: 'objet court' }, description: { type: 'STRING', description: 'détail de la demande, rédigé à la première personne' } }, required: ['subject', 'description'] },
    },
    {
      name: 'prepare_lost_item', description: "Prépare (sans l'envoyer) une déclaration d'objet perdu ou trouvé : l'utilisateur relira et enverra lui-même.",
      parameters: { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: ['lost', 'found'] }, title: { type: 'STRING' }, location: { type: 'STRING' } }, required: ['kind', 'title'] },
    },
  ],
}];

/** Convertit les appels de fonction du modèle en actions VALIDÉES (clés connues, droits, longueurs, caractères). Tout le reste est ignoré. */
export function actionsFromCalls(user: AuthUser, calls: { name: string; args: any }[] = []): UniAction[] {
  const out: UniAction[] = [];
  for (const c of calls.slice(0, 3)) {
    const a = c.args ?? {};
    if (c.name === 'go_to' && typeof a.page === 'string' && allowed(user, a.page)) {
      const anchor = typeof a.anchor === 'string' && UNI_ANCHORS[a.anchor] === a.page ? a.anchor : DEFAULT_ANCHOR[a.page];
      out.push({ type: 'navigate', page: a.page, label: UNI_PAGES[a.page].label, ...(anchor ? { anchor } : {}) });
    } else if (c.name === 'prepare_ticket' && can(user, 'support.create')) {
      const subject = clean(a.subject, 120), description = clean(a.description, 1000);
      if (subject.length >= 3) out.push({ type: 'ticket', label: 'Préparer ma demande d’assistance', subject, description });
    } else if (c.name === 'prepare_lost_item' && can(user, 'lost.declare') && (a.kind === 'lost' || a.kind === 'found')) {
      const title = clean(a.title, 120);
      if (title.length >= 2) out.push({ type: 'lost', label: a.kind === 'lost' ? 'Préparer ma déclaration d’objet perdu' : 'Préparer ma déclaration d’objet trouvé', kind: a.kind, title, location: clean(a.location, 160) });
    }
  }
  return out;
}

const PAGE_WORDS: [string, RegExp][] = [
  ['assignments', /\bdevoirs?\b/], ['planning', /emploi du temps|planning|horaires?/], ['learn', /\bcours\b|ressources?/], ['chat', /messagerie|\bmessages?\b|\bchat\b/], ['campus', /annonces?|actualites?/], ['events', /evenements?|conferences?|seminaires?/],
  ['lost', /objets? (perdus?|trouves?)/], ['opportunities', /\bstages?\b|bourses?|opportunites?/], ['map', /carte du campus|plan du campus|campus.*carte/],
  ['card', /carte (etudiante|d.?etudiant)/], ['attendance', /presences?|pointage|emargement/], ['progress', /progression|mes notes|mes resultats/],
  ['support', /assistance|\bsupport\b|\bticket\b|demande administrative/], ['groups', /groupes? de travail|\bprojets?\b/], ['profile', /\bprofil\b|mot de passe|parametres?|securite/], ['dashboard', /tableau de bord|accueil/],
];
const GO_VERB = /(emmene|amene|conduis|guide|va (a|au|aux|sur)|vas (a|au|aux)|aller (a|au|aux|sur)|ouvre|ouvrir|affiche|montre|fais.moi voir|je veux (voir|aller|ouvrir)|ou (est|se trouve|trouver)|ou (je peux|puis.?je|on peut|peut.on|modifier|changer|regler|configurer)|comment (acceder|aller|modifier|changer|regler|configurer))/;
const TICKET_VERB = /(ouvr\w+|cre\w+|fai\w+|envoy\w+|depos\w+|prepar\w+).{0,25}(ticket|demande)|(attestation|releve de notes|certificat de scolarite|reclamation)/;
const LOST_VERB = /(j.?ai (perdu|trouve)|declarer? (un )?objet|objet (perdu|trouve))/;

/** Détection déterministe (sans IA) : fonctionne même quand le fournisseur est indisponible, et reste prévisible. */
export function ruleActions(user: AuthUser, question: string): UniAction[] {
  const q = norm(question);
  const out: UniAction[] = [];
  if (TICKET_VERB.test(q) && can(user, 'support.create')) {
    out.push({ type: 'ticket', label: 'Préparer ma demande d’assistance', subject: clean(question.replace(/[?!.]+$/, ''), 120), description: clean(question, 1000) });
    return out;
  }
  if (LOST_VERB.test(q) && can(user, 'lost.declare')) {
    const lost = !/trouv/.test(q.replace('objet trouve', '')) || /perdu/.test(q);
    out.push({ type: 'lost', label: lost ? 'Préparer ma déclaration d’objet perdu' : 'Préparer ma déclaration d’objet trouvé', kind: lost ? 'lost' : 'found', title: clean(question, 120), location: '' });
    return out;
  }
  if (GO_VERB.test(q)) {
    const hit = PAGE_WORDS.find(([, re]) => re.test(q));
    if (hit && allowed(user, hit[0])) {
      const page = hit[0] === 'assignments' ? 'assignments' : hit[0];
      out.push({ type: 'navigate', page, label: UNI_PAGES[page].label, ...(DEFAULT_ANCHOR[page] ? { anchor: DEFAULT_ANCHOR[page] } : {}) });
    }
  }
  return out;
}

export function mergeActions(...lists: UniAction[][]): UniAction[] {
  const seen = new Set<string>(); const out: UniAction[] = [];
  for (const a of lists.flat()) {
    const key = a.type === 'navigate' ? `n:${a.page}` : `${a.type}`;
    if (!seen.has(key)) { seen.add(key); out.push(a); }
  }
  return out.slice(0, 3);
}
