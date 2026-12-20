import { speechSupported, toggleSpeech, useSpeaking, useStopSpeechOnLeave } from '../lib/speech';
import { I } from './icons';

/** Bouton « Écouter » : lit le texte à voix haute avec la voix de l'appareil ; masqué si le navigateur ne sait pas parler. */
export function ReadAloudButton({ id, text, label = 'Écouter' }: { id: string; text: string; label?: string }) {
  const speaking = useSpeaking() === id;
  useStopSpeechOnLeave();
  if (!speechSupported()) return null;
  return (
    <button type="button" className="btn btn-secondary btn-sm" aria-pressed={speaking} onClick={() => toggleSpeech(id, text)}>
      <I.volume size={15} /> {speaking ? 'Arrêter la lecture' : label}
    </button>
  );
}
