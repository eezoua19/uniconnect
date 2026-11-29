import { Link } from 'react-router';

/** Liens de bas de page présents sur toutes les pages publiques et dans l'application. */
export function LegalLinks({ className = '' }: { className?: string }) {
  return (
    <nav className={`legal-links ${className}`} aria-label="Informations légales">
      <Link to="/confidentialite">Confidentialité</Link>
      <Link to="/conditions">Conditions d’utilisation</Link>
      <Link to="/cookies">Cookies</Link>
    </nav>
  );
}
