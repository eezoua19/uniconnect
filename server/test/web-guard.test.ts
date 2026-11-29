// Garde-fous statiques sur le code de l'interface (pas de test navigateur disponible dans ce projet).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(import.meta.dirname, '../../web/src');
function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.(tsx?|jsx?)$/.test(e.name) ? [path.join(dir, e.name)] : []));
}

describe('Interface : motifs de code connus pour planter', () => {
  test('aucun useEffect ne renvoie la valeur d’une expression (React l’appellerait comme fonction de nettoyage → page blanche)', () => {
    // Plantage constaté en réel : `useEffect(() => el?.scrollIntoView(...), [...])` → « destroy is not a function » au démontage.
    // Écrire `useEffect(() => { … }, [...])` ; un nettoyage se renvoie sous forme de fonction : `() => () => …`.
    const bad: string[] = [];
    for (const f of files(SRC)) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/useEffect\(\(\) => (?!\{|\(\) =>)/.test(line)) bad.push(`${path.relative(SRC, f)}:${i + 1}  ${line.trim().slice(0, 100)}`);
      });
    }
    assert.deepEqual(bad, [], `useEffect à corps d'expression :\n${bad.join('\n')}`);
  });
});
