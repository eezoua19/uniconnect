import { Component, type ReactNode } from 'react';

/** Filet de sécurité : une erreur de rendu n'écrase pas toute l'application (la navigation reste utilisable). */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('[ErrorBoundary]', error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty" role="alert">
        <h4>Cette page a rencontré un problème</h4>
        <p style={{ margin: '0 auto 16px' }}>Le reste de UniConnect fonctionne. Vos données n’ont pas été modifiées.</p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn btn-primary" onClick={() => this.setState({ error: null })}>Réessayer</button>
          <a className="btn btn-secondary" href="/">Retour à l’accueil</a>
        </div>
      </div>
    );
  }
}
