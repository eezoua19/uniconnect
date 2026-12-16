import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Badge, Empty, Progress, Tabs } from './ui';

describe('Composants de base', () => {
  test('Tabs : rôle tablist, onglet actif annoncé, changement au clic', () => {
    const onChange = vi.fn();
    render(<Tabs value="a" onChange={onChange} items={[{ id: 'a', label: 'Camarades' }, { id: 'b', label: 'Clubs', count: 3 }]} />);
    expect(screen.getByRole('tablist')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Camarades' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Clubs · 3' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  test('Progress : valeur bornée entre 0 et 100 et nom accessible', () => {
    render(<Progress value={140} label="Assiduité" />);
    const bar = screen.getByRole('progressbar', { name: 'Assiduité' });
    expect(bar.getAttribute('aria-valuenow')).toBe('140');
    expect((bar.firstChild as HTMLElement).style.width).toBe('100%');
  });

  test('Empty : titre, texte et action', () => {
    render(<Empty title="Aucun club" action={<button>Créer</button>}>Lance le premier.</Empty>);
    expect(screen.getByRole('heading', { name: 'Aucun club' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Créer' })).toBeTruthy();
  });

  test('Badge : classe de couleur appliquée', () => {
    render(<Badge kind="success">Membre</Badge>);
    expect(screen.getByText('Membre').className).toContain('success');
  });
});
