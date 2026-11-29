import { Link, useLocation } from 'react-router';
import { useAuth } from '../../lib/auth';
import { PublicHead } from './Legal';

/** Page 404 : valable connecté ou non. Propose un retour clair ; le serveur répond aussi par le code HTTP 404. */
export function NotFoundPage() {
  const { me } = useAuth();
  const { pathname } = useLocation();
  return (
    <div className="public-page">
      <PublicHead />
      <main id="contenu" className="nf" tabIndex={-1}>
        <div>
          <div className="nf-code">Erreur 404</div>
          <h1>Page introuvable</h1>
          <p>L’adresse <code>{pathname.length > 60 ? pathname.slice(0, 60) + '…' : pathname}</code> n’existe pas ou a été déplacée. Vérifiez l’adresse, ou repartez de l’accueil.</p>
          <div className="row wrap">
            <Link className="btn btn-primary btn-lg" to="/">{me ? 'Retour au tableau de bord' : 'Aller à la connexion'}</Link>
            {me && <Link className="btn btn-secondary btn-lg" to="/support/nouveau">Signaler un problème</Link>}
          </div>
        </div>
      </main>
    </div>
  );
}
