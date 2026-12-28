import test from "node:test";
import assert from "node:assert/strict";
import f from "../module/bleach/forge-data.mjs";
import * as R from "../module/bleach/rules.mjs";

test("tiers follow the level table", () => {
  assert.deepEqual([0, 1, 3, 4, 6, 7, 10, 11, 13, 14, 16, 17, 19, 20].map(R.baseTier), [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7]);
  assert.equal(R.currentTier(4, { bonus: 1 }), 5);
  assert.equal(R.currentTier(7, { bonus: 2 }), 8);
  assert.equal(R.currentTier(5, { bonus: 2 }), 7);
  assert.equal(R.currentTier(4, { held: 3 }), 1);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(R.abilityMaximum), [20, 20, 22, 24, 26, 28, 30, 30]);
});
test("handbook example Rin at level 1", () => {
  assert.equal(R.maxReiryoku({ classes: [{ levels: 1, value: 2 }], level: 1, spirit: 1 }), 13);
  assert.equal(R.maxStamina({ con: 3, level: 1 }), 6);
  assert.equal(R.proficiency(1), 2);
  assert.equal(R.proficiency(20), 6);
});
test("the Gap", () => {
  assert.equal(R.gapDamage(5, 3).multiplier, 2);
  assert.equal(R.gapDamage(3, 5).multiplier, 0.5);
  assert.equal(R.gapDamage(5, 4).multiplier, 1.5);
  assert.equal(R.gapDamage(4, 5).multiplier, 1);
  assert.equal(R.gapDamage(1, 6).multiplier, 0);
  assert.equal(R.gapDamage(1, 6, { opening: true }).multiplier, 1);
  assert.equal(R.gapDamage(6, 3, { opening: true }).multiplier, 3);
  assert.equal(R.gapDamage(3, 5, { attackerHelp: 4 }).multiplier, 1, "help never turns the Gap around");
  assert.equal(R.gapDamage(5, 3, { defenderHelp: 1 }).multiplier, 1.5);
});
test("signature table", () => {
  assert.deepEqual([2, 3, 4, 5, 6, 7, 8].map(t => R.signatureDice(t)), [4, 7, 10, 13, 17, 20, 23]);
  assert.deepEqual([2, 3, 4, 5, 6, 7, 8].map(R.signatureCost), [6, 8, 10, 12, 14, 16, 18]);
});
test("soul points and prices", () => {
  assert.equal(R.soulPoints("first", 2, { flaws: 3 }), 6);
  assert.equal(R.soulPoints("second", 3), 0);
  assert.equal(R.soulPoints("final", 7, { bond: 5 }), 7);
  // Jonas: Stolen Sense (2>1), Signature Strike 2, Drag 1, Fog 1 = 5
  assert.equal(R.effectsPrice([{ name: "Stolen Sense", cost: 2 }, { name: "Signature Strike", cost: 2 }, { name: "Drag", cost: 1 }, { name: "Fog", cost: 1 }], ["Stolen Sense", "Fear"]), 5);
  assert.equal(R.effectsPrice([{ name: "Fear", cost: 1 }], ["Fear"]), 1);
});
test("release costs", () => {
  assert.equal(R.releaseCost("second", { heat: 3 }), 1);
  assert.equal(R.releaseCost("final", { heat: 1 }), 4);
  assert.equal(R.releaseCost("second", { firstTime: true }), 0);
  assert.equal(R.releaseUpkeep("second", 0), 2);
  assert.equal(R.releaseUpkeep("second", 2, 2), 0);
  assert.equal(R.releaseUpkeep("second", 2, 3), 1);
  assert.equal(R.releaseRounds("final", 0), 3);
});
test("technique dice", () => {
  assert.equal(R.techniqueFormula("3d8", { charged: true }), "4d8");
  assert.equal(R.techniqueFormula("10d8", { charged: true }), "15d8");
  assert.equal(R.techniqueFormula("3d8", { rank: 1, castRank: 3 }), "9d8");
  assert.equal(R.techniqueFormula("1d8", { rank: 1, castRank: 3, activation: "bonus" }), "3d8");
  assert.equal(R.techniqueFormula("3d8", { rank: 1, castRank: 6, scaling: "cero" }), "19d8");
  assert.equal(R.techniqueFormula("14d8", { rank: 4, castRank: 4, stars: ["die"] }), "16d8");
  assert.equal(R.techniqueFormula("2d8 + @spirit", { rank: 1, castRank: 2 }), "5d8 + @spirit");
  assert.equal(R.techniqueCost(3, { stars: ["cost"] }), 8);
});
test("handbook example of a Clash", () => {
  assert.equal(R.clashModifier({ ownRank: 3, otherRank: 2, ownTier: 3, otherTier: 3 }), 2);
  assert.deepEqual(R.clashResult(6).conditions, ["staggered"]);
});
test("forge data is complete", () => {
  assert.equal(f.effects.length, 77);
  assert.equal(f.schriften.length, 26);
  assert.equal(new Set(f.effects.map(e => e.id)).size, 77);
  const names = new Set(f.effects.map(e => e.name));
  for ( const a of f.aspects ) for ( const n of a.affinity ) assert.ok(names.has(n), `${a.name}: ${n}`);
});
test("training on free days", () => {
  assert.equal(R.trainingDC(1), 13);
  assert.equal(R.trainingDC(4), 16);
  assert.equal(R.trainingMarks(12, 1), 0);
  assert.equal(R.trainingMarks(13, 1), 1);
  assert.equal(R.trainingMarks(18, 1), 2);
  assert.equal(R.trainingMarks(18, 1, { master: true }), 3);
  assert.equal(R.trainingMarks(12, 1, { master: true }), 0, "a master only helps on a success");
  assert.equal(R.trainingMarks(22, 7, { natural: 20 }), 3);
});
test("highest Rank of a Technique follows the Base Tier", () => {
  assert.deepEqual([0, 1, 3, 6, 8].map(R.highestRank), [1, 1, 3, 6, 6]);
});
