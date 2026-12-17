// HIST-ET-015, critério 4c (B14): só W01 a W05 entram; só os avisos que apareceram ficam em warnings_ack.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';
import { approve, draftWeek, freeExercises, stateOf } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approvewarn');
  ex = await freeExercises(w);
});
afterAll(async () => { await w?.close(); });

const withW05 = (start: string) => draftWeek(w, { start, items: [{ exerciseId: ex[0]!, blockKind: 'strength' }] }); // força sem marca de 1RM: só o W05 aparece

describe('confirmedWarnings', () => {
  it('valor fora de W01 a W05, texto livre ou aviso repetido: 400 VALIDATION_FAILED, nada gravado', async () => {
    const { versionId } = await withW05('2027-11-01');
    for (const confirmedWarnings of [['W99', 'x'], ['R03'], ['W05', 'W05'], ['W01', 'W02', 'W03', 'W04', 'W05', 'W05']]) {
      const r = await approve(w, versionId, { confirmedWarnings, restrictionConfirmed: true });
      expect(r.status, JSON.stringify(confirmedWarnings)).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect(await stateOf(w, versionId)).toMatchObject({ state: 'draft', warnings_ack: [] });
  });

  it('confirma W02 quando só o W05 apareceu: WARNING_NOT_CONFIRMED com [W05] e warnings_ack não é gravado', async () => {
    const { versionId } = await withW05('2027-12-06');
    const r = await approve(w, versionId, { confirmedWarnings: ['W02'], restrictionConfirmed: true });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatchObject({ code: 'WARNING_NOT_CONFIRMED', details: [{ codes: ['W05'] }] });
    expect(await stateOf(w, versionId)).toMatchObject({ state: 'draft', warnings_ack: [] });
  });

  it('confirma W05 e W02: aprova e grava só a interseção, o W05', async () => {
    const { versionId } = await withW05('2028-01-03');
    const r = await approve(w, versionId, { confirmedWarnings: ['W02', 'W05'], restrictionConfirmed: true });
    expect(r.status, r.text).toBe(200);
    expect(r.body.warningsAck).toEqual(['W05']);
    expect((await stateOf(w, versionId)).warnings_ack).toEqual(['W05']);
  });

  it('campo a mais no corpo e corpo sem a lista: 400', async () => {
    const { versionId } = await withW05('2028-02-07');
    expect((await approve(w, versionId, { confirmedWarnings: [], extra: 1 })).status).toBe(400);
    expect((await approve(w, versionId, {})).status).toBe(400);
  });
});
