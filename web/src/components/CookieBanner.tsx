import { Link } from 'react-router';
import { setConsent, useConsent } from '../lib/consent';
import { Button } from './ui';

/** Bandeau de consentement : « Refuser » et « Accepter » ont le même poids visuel, et rien n'est envoyé avant le choix. */
export function CookieBanner() {
  const { decided } = useConsent();
  if (decided) return null;
  return (
    <section className="cookie-banner" aria-label="Cookies et mesure d’audience">
      <div className="cookie-text">
        <strong>Mesure d’audience</strong>
        <p>Nous comptons les pages vues pour améliorer UniConnect, sans adresse IP ni identifiant. C’est facultatif : le site fonctionne de la même façon si vous refusez. <Link to="/cookies">En savoir plus</Link></p>
      </div>
      <div className="cookie-actions">
        <Button onClick={() => setConsent(false)}>Refuser</Button>
        <Button onClick={() => setConsent(true)}>Accepter</Button>
      </div>
    </section>
  );
}
