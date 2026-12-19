// Analyse statique (ESLint 9, configuration « flat »). Lancement : npm run lint
// Règles bloquantes : erreurs réelles (hooks React mal utilisés, code inatteignable, accessibilité des éléments interactifs…).
// Les règles de style ou de dette connue (any, variables inutilisées) sont des avertissements : elles guident sans bloquer la CI.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '.e2e-data/**', '.e2e-data-prod/**', '.demo-public/**', 'test-results/**', 'playwright-report/**', 'web/public/sw.js', 'web/public/ocr/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',            // dette assumée et documentée (docs/AUTO_EVALUATION.md) : à réduire module par module
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-control-regex': 'off',                              // nettoyage volontaire des caractères de contrôle (CSV, voix, actions d'Uni)
      '@typescript-eslint/no-namespace': ['error', { allowDeclarations: true }],   // augmentation du type Request d'Express
    },
  },
  {
    files: ['server/**/*.ts', 'scripts/**/*.{js,mjs}', 'e2e/**/*.{ts,mjs}', '*.config.{js,ts}'],
    // les scripts d'audit et de test exécutent aussi du code dans la page (page.evaluate) : globals du navigateur en plus
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      ...jsxA11y.flatConfigs.recommended.rules,
      // Choix assumés : focus placé à l'ouverture des boîtes de dialogue et de la recherche ; zones défilantes rendues
      // focalisables (tabIndex=0) pour le clavier, comme le demande axe ; pas de sous-titres possibles sur un appel vidéo en direct.
      'jsx-a11y/no-autofocus': 'off',
      'jsx-a11y/no-noninteractive-tabindex': 'off',
      'jsx-a11y/media-has-caption': 'off',
      'jsx-a11y/no-static-element-interactions': 'warn',
      'jsx-a11y/click-events-have-key-events': 'warn',
    },
  },
);
