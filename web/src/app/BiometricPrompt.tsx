import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { deviceName, passkeyError, passkeysAvailable, registerPasskey } from '../lib/passkey';
import { Button, Modal, useToast } from '../components/ui';
import { useSensitive } from '../modules/admin/Admin';
import { I } from '../components/icons';
import { BioChoice } from '../components/BioChoice';

/**
 * Proposé une fois, juste après l'inscription et la première connexion d'un étudiant : « activer Face ID / empreinte » pour se reconnecter
 * d'un geste après une déconnexion. Seul l'étudiant dont l'appareil sait faire de la biométrie le voit ; « Plus tard » ne le redemande pas
 * sur cet appareil (le choix reste dans Profil › Sécurité).
 */
export function BiometricPrompt() {
  const { me } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const sensitive = useSensitive();
  const key = `uc-bio-asked-${me?.user.id}`;
  const [capable, setCapable] = useState(false); const [closed, setClosed] = useState(() => !!localStorage.getItem(key)); const [busy, setBusy] = useState(false);
  const offered = (() => { try { return !!sessionStorage.getItem('uc-bio-offer'); } catch { return false; } })();
  const isStudent = offered && !!me && me.roles.length === 1 && me.roles[0] === 'student' && !!me.user.onboarded_at;
  useEffect(() => { if (isStudent) passkeysAvailable().then(setCapable); }, [isStudent]);
  const list = useQuery({ queryKey: ['passkeys'], queryFn: () => api.get('/auth/passkeys'), enabled: isStudent && capable && !closed });
  const close = () => { try { localStorage.setItem(key, '1'); sessionStorage.removeItem('uc-bio-offer'); } catch { /* stockage indisponible */ } setClosed(true); };
  if (!isStudent || !capable || closed || !list.data?.eligible || list.data.credentials.length > 0) return sensitive.modal;
  async function enable() {
    setBusy(true);
    try {
      await sensitive.run(() => registerPasskey(deviceName()), () => { toast('Face ID / empreinte activé : reconnectez-vous d’un geste', 'success'); qc.invalidateQueries({ queryKey: ['passkeys'] }); close(); });
    } catch (e) { toast(passkeyError(e), 'error'); } finally { setBusy(false); }
  }
  return (
    <>
      <Modal title="Se reconnecter plus facilement ?" onClose={close} footer={<><Button variant="ghost" onClick={close}>Plus tard</Button><Button variant="primary" loading={busy} onClick={enable}><I.shield size={16} /> Activer Face ID / empreinte</Button></>}>
        <div className="stack">
          <p>Après une déconnexion, ouvrez UniConnect d’un simple geste, sans retaper votre e-mail ni votre mot de passe. Que préférez-vous utiliser ?</p>
          <BioChoice />
          <p className="small muted">Votre visage et votre empreinte restent sur votre appareil : UniConnect n’en reçoit jamais de copie. Vous pourrez retirer l’appareil à tout moment dans Profil › Sécurité.</p>
        </div>
      </Modal>
      {sensitive.modal}
    </>
  );
}
