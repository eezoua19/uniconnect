import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Modal } from '../components/ui';
import { I } from '../components/icons';

const STEPS: Record<string, { icon: keyof typeof I; title: string; text: string }[]> = {
  student: [
    { icon: 'home', title: 'Votre tableau de bord', text: 'Prochains cours, devoirs à rendre, annonces officielles : l’essentiel de votre journée au même endroit.' },
    { icon: 'book', title: 'Cours, devoirs et progression', text: 'Retrouvez vos supports, déposez vos travaux avant l’échéance et suivez votre avancement sans classement public.' },
    { icon: 'qr', title: 'Présences et carte étudiante', text: 'Validez votre présence en scannant le QR de la séance. Votre carte numérique est dans UniID et son code se renouvelle seul.' },
    { icon: 'sparkle', title: 'UniAssist vous guide', text: 'Posez vos questions en français : l’assistant ne répond qu’à partir des données réelles auxquelles vous avez accès.' },
  ],
  teacher: [
    { icon: 'book', title: 'Publiez vos cours', text: 'Créez un cours, ajoutez supports, TD et corrigés, ciblez filière, niveau ou groupe, et programmez la publication.' },
    { icon: 'qr', title: 'Séances de présence', text: 'Ouvrez une séance : un QR qui se renouvelle toutes les quelques secondes limite les partages de capture d’écran.' },
    { icon: 'calendar', title: 'Votre emploi du temps', text: 'Salles et groupes à jour, avec notification automatique en cas de changement ou d’annulation.' },
  ],
  staff: [
    { icon: 'shield', title: 'Votre périmètre', text: 'Vos accès dépendent des permissions qui vous sont attribuées. Toute action sensible est tracée dans le journal d’audit.' },
    { icon: 'lifebuoy', title: 'Demandes administratives', text: 'Traitez les demandes de votre service, avec priorités, délais et escalade automatique en cas de retard.' },
    { icon: 'megaphone', title: 'Communications officielles', text: 'Publiez des annonces ciblées. Les communications officielles sont clairement identifiées pour les étudiants.' },
  ],
};

export function Onboarding({ onDone }: { onDone: () => void }) {
  const { me } = useAuth();
  const nav = useNavigate();
  const key = me?.roles.includes('student') ? 'student' : me?.roles.includes('teacher') ? 'teacher' : 'staff';
  const steps = STEPS[key];
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const last = i === steps.length;

  async function finish(goProfile = false) {
    setBusy(true);
    try { await api.post('/auth/onboarding', { done: true }); } finally { setBusy(false); }
    onDone();
    if (goProfile) nav('/profil');
  }

  const step = steps[i];
  const Icon = step ? I[step.icon] : I.check;
  return (
    <Modal title={last ? 'Vous êtes prêt·e' : `Bienvenue, ${me?.user.first_name}`} onClose={() => finish()}
      footer={<>
        <Button variant="ghost" onClick={() => finish()} loading={busy}>Passer</Button>
        {i > 0 && <Button onClick={() => setI(i - 1)}>Précédent</Button>}
        {!last ? <Button variant="primary" onClick={() => setI(i + 1)}>Suivant</Button> : <Button variant="primary" onClick={() => finish(true)} loading={busy}>Compléter mon profil</Button>}
      </>}>
      <div className="stack" style={{ alignItems: 'flex-start', minHeight: 170 }}>
        <div className="row" aria-hidden>{[...steps, null].map((_, n) => <span key={n} style={{ width: n === i ? 24 : 8, height: 8, borderRadius: 4, background: n <= i ? 'var(--accent-600)' : 'var(--mineral-200)', transition: 'width .3s' }} />)}</div>
        <span className="avatar lg" style={{ borderRadius: 16 }}><Icon size={26} /></span>
        {last ? (
          <>
            <h3>Votre espace est configuré</h3>
            <p className="muted">Vous pouvez reprendre cette visite à tout moment depuis votre profil. Complétez vos informations et vos préférences de notification pour ne rien manquer. Astuce : <span className="kbd">Ctrl</span> + <span className="kbd">K</span> ouvre la recherche globale.</p>
          </>
        ) : (<><h3>{step.title}</h3><p className="muted">{step.text}</p></>)}
      </div>
    </Modal>
  );
}
