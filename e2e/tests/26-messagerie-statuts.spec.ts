import { test, expect } from '@playwright/test';
import { ACCOUNTS, apiLogin, db, trackErrors } from './helpers';

// Messagerie façon messageries mobiles (réponses, réactions, accusés) et statuts de 24 h, du point de vue de Kévin (etudiant1).
test.describe('Messagerie et statuts', () => {
  test('liste : statuts en haut, aperçu, filtre « Non lues », coches de lecture', async ({ page }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/chat');
    await expect(page.getByRole('heading', { name: 'Discussions' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Fatou : nouveau statut/ })).toBeVisible();
    // « Lu » si les tests d'appels sont passés avant (Fatou a ouvert la conversation), « Reçu » sinon
    await expect(page.locator('.chat-item', { hasText: 'Fatou Bamba' }).getByLabel(/^(Reçu|Lu)$/)).toBeVisible();
    await page.getByRole('button', { name: /^Non lues/ }).click();
    await expect(page.locator('.chat-item')).toHaveCount(2);
    await expect(page.locator('.chat-item', { hasText: 'Jean Koffi' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('discussion : répondre en citant un message, puis réagir', async ({ page }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/chat');
    await page.locator('.chat-item', { hasText: 'Fatou Bamba' }).click();
    const quoted = page.locator('.msg', { hasText: 'Merci beaucoup, tu me sauves' });
    await quoted.hover();
    await quoted.getByRole('button', { name: 'Répondre' }).click();
    await expect(page.locator('.chat-replying')).toContainText('Merci beaucoup');
    await page.getByRole('textbox', { name: 'Votre message' }).fill('Avec plaisir 😉');
    await page.keyboard.press('Enter');
    const sent = page.locator('.msg.mine', { hasText: 'Avec plaisir' });
    await expect(sent.locator('.bubble-quote')).toContainText('Merci beaucoup');
    await sent.hover();
    await sent.getByRole('button', { name: 'Réagir' }).click();
    await page.getByRole('button', { name: 'Réagir 🙏' }).click();
    await expect(sent.locator('.bubble-reactions')).toContainText('🙏');
    const row = db("SELECT r.emoji FROM message_reactions r JOIN messages m ON m.id = r.message_id WHERE m.body = 'Avec plaisir 😉'");
    expect(row.map((r) => r.emoji)).toEqual(['🙏']);
    expect(errors).toEqual([]);
  });

  test('statuts : lire celui d’un contact, y répondre, publier le sien et voir « Vu par »', async ({ page }) => {
    const errors = trackErrors(page);
    await apiLogin(page, ACCOUNTS.student);
    await page.goto('/chat');
    await page.getByRole('button', { name: /^Fatou : nouveau statut/ }).click();
    const viewer = page.getByRole('dialog', { name: /Statut de Fatou/ });
    await expect(viewer).toContainText('J-3 avant les partiels');
    await viewer.getByRole('textbox', { name: 'Répondre à Fatou' }).fill('Je viens avec toi !');
    await viewer.getByRole('button', { name: 'Envoyer la réponse' }).click();
    await expect(page.getByText('Réponse envoyée en message privé')).toBeVisible();
    await page.keyboard.press('Escape');
    // La réponse arrive dans la discussion, avec l'extrait du statut
    await page.locator('.chat-item', { hasText: 'Fatou Bamba' }).click();
    await expect(page.locator('.msg.mine', { hasText: 'Je viens avec toi' }).locator('.bubble-quote.status')).toContainText('J-3 avant les partiels');

    await page.getByRole('button', { name: 'Nouveau statut', exact: true }).click();
    await page.getByRole('textbox', { name: 'Texte du statut' }).fill('Soutenance réussie 🎉');
    await page.getByRole('radio', { name: 'Vert' }).click();
    await page.getByRole('button', { name: /Publier/ }).click();
    await expect(page.getByText('Statut publié pour 24 h')).toBeVisible();
    await page.getByRole('button', { name: 'Mon statut : voir' }).click();
    const mine = page.getByRole('dialog', { name: /Statut de Kévin/ });
    await expect(mine.getByRole('button', { name: /Vu par \d+/ })).toBeVisible();
    const st = db("SELECT bg, expires_at, created_at FROM statuses WHERE body = 'Soutenance réussie 🎉'")[0];
    expect(st.bg).toBe('vert');
    expect(Date.parse(st.expires_at) - Date.parse(st.created_at)).toBeGreaterThan(23.9 * 3600_000);
    expect(errors).toEqual([]);
  });
});
