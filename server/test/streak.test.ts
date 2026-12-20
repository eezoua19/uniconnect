import './env.ts';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceStreak, type DayRecord } from '../src/lib/streak.ts';

const r = (day: string, status: DayRecord['status']): DayRecord => ({ day, status });

describe('Série d’assiduité', () => {
  test('aucune séance : série à zéro, sans erreur', () => {
    assert.deepEqual(attendanceStreak([]), { current: 0, best: 0, lastDay: null });
  });
  test('jours de présence d’affilée ; les jours sans séance sont ignorés', () => {
    const s = attendanceStreak([r('2031-03-07', 'present'), r('2031-03-10', 'late'), r('2031-03-11', 'present')]);   // vendredi, lundi, mardi
    assert.equal(s.current, 3); assert.equal(s.best, 3); assert.equal(s.lastDay, '2031-03-11');
  });
  test('une absence casse la série ; la meilleure série reste mémorisée', () => {
    const s = attendanceStreak([r('2031-03-03', 'present'), r('2031-03-04', 'present'), r('2031-03-05', 'present'), r('2031-03-06', 'absent'), r('2031-03-07', 'present')]);
    assert.equal(s.current, 1); assert.equal(s.best, 3);
  });
  test('une journée entièrement excusée est neutre : elle ne casse pas la série et ne compte pas', () => {
    const s = attendanceStreak([r('2031-03-03', 'present'), r('2031-03-04', 'excused'), r('2031-03-05', 'present')]);
    assert.equal(s.current, 2);
  });
  test('une absence dans une journée casse celle-ci même avec une autre séance pointée ; corrigée en « excusée » elle ne casse plus rien', () => {
    assert.equal(attendanceStreak([r('2031-03-03', 'present'), r('2031-03-04', 'present'), r('2031-03-04', 'absent'), r('2031-03-05', 'present')]).current, 1);
    assert.equal(attendanceStreak([r('2031-03-03', 'present'), r('2031-03-04', 'present'), r('2031-03-04', 'excused'), r('2031-03-05', 'present')]).current, 3);
  });
  test('l’ordre des données reçues n’a pas d’importance', () => {
    const a = [r('2031-03-05', 'present'), r('2031-03-03', 'present'), r('2031-03-04', 'absent')];
    assert.equal(attendanceStreak(a).current, 1);
    assert.equal(attendanceStreak([...a].reverse()).current, 1);
  });
});
