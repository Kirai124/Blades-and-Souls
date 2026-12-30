/**
 * Pure rules of Blades and Souls. No Foundry globals, so everything here is covered by Node tests.
 */

export const TIER_NAMES = ["Human", "Awakened", "Seated", "Lieutenant", "Captain", "Commander", "Paragon", "Sovereign", "Transcendent"];
export const STAGES = ["", "first", "second", "final"];
export const TECHNIQUE_COST = [0, 3, 6, 10, 15, 20, 25];
export const CERO_DICE = [0, 3, 5, 8, 11, 15, 19];
const TIER_LEVELS = [1, 4, 7, 11, 14, 17, 20];
const SIGNATURE = { 2: 4, 3: 7, 4: 10, 5: 13, 6: 17, 7: 20, 8: 23 };
const SOUL_POINTS = {
  first: { 2: 4, 3: 5, 4: 6, 5: 7, 6: 8, 7: 9 },
  second: { 4: 4, 5: 5, 6: 6, 7: 7 },
  final: { 6: 5, 7: 6 }
};
export const STAGE_NEEDS = { first: { tier: 2, bond: 2 }, second: { tier: 4, bond: 3 }, final: { tier: 6, bond: 4 } };
export const BLADE_DC = [0, 12, 14, 16, 18, 20, 22, 24];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d=0) => Number.isFinite(Number(v)) ? Number(v) : d;

export function baseTier(level) {
  return TIER_LEVELS.filter(l => num(level) >= l).length;
}

/** Current Tier: never more than one above the Base Tier, unless a rule grants +2 or more. */
export function currentTier(base, { bonus=0, held=0 }={}) {
  const cap = Math.min(8, base + Math.max(1, bonus));
  return clamp(base + bonus - held, 0, cap);
}

export function abilityMaximum(tier) {
  return tier >= 7 ? 30 : [20, 20, 20, 22, 24, 26, 28][clamp(tier, 0, 6)];
}

export function proficiency(level) {
  return 2 + Math.floor((Math.max(1, num(level)) - 1) / 4);
}

export function maxReiryoku({ classes=[], level=0, spirit=0, bonus=0 }) {
  const cls = classes.reduce((s, c) => s + (num(c.levels) * num(c.value)), 0);
  return Math.max(0, 10 + cls + (spirit * level) + bonus);
}

export function maxStamina({ con=0, level=0, bonus=0 }) {
  return Math.max(0, 3 + con + Math.floor(level / 2) + bonus);
}

export function signatureDice(tier, extra=0) {
  return tier < 2 ? 0 : SIGNATURE[clamp(tier, 2, 8)] + extra;
}

export function signatureCost(tier) {
  return tier < 2 ? 0 : 2 + (2 * clamp(tier, 2, 8));
}

/**
 * Damage multiplier of the Reiatsu Gap.
 * @param {number} attacker  Current Tier of the attacker.
 * @param {number} defender  Current Tier of the defender.
 * @param {object} [o]
 * @param {boolean} [o.opening]     Critical hit: a weaker attacker ignores the Gap.
 * @param {number} [o.attackerHelp] Steps that shrink the Gap for a weaker attacker (Combined Assault, Resolve).
 * @param {number} [o.defenderHelp] Steps that shrink the Gap for a weaker defender (Resolve, Final Release).
 * @returns {{gap: number, multiplier: number}}  Positive gap: the attacker is stronger.
 */
export function gapDamage(attacker, defender, { opening=false, attackerHelp=0, defenderHelp=0 }={}) {
  let gap = attacker - defender;
  if ( gap < 0 ) gap = opening ? 0 : Math.min(0, gap + attackerHelp);
  else if ( gap > 0 ) gap = Math.max(0, gap - defenderHelp);
  const multiplier = gap >= 0 ? [1, 1.5, 2, 3, 4][Math.min(4, gap)] : [1, 1, 0.5, 0.25, 0][Math.min(4, -gap)];
  return { gap, multiplier };
}

/** What Pressure does to a weaker creature: `sure` happens without a saving throw, `save` only on a failed one. */
export function pressureEffect(gap) {
  if ( gap <= 0 ) return { sure: [], save: [] };
  if ( gap >= 4 ) return { sure: ["crushed", "prone"], save: ["unconscious"] };
  return { sure: [], save: [["pressured"], ["pressured", "prone"], ["crushed", "prone"]][gap - 1] };
}

/** Soul Points of one Release. */
export function soulPoints(stage, tier, { bond=1, flaws=0, bonus=0 }={}) {
  const table = SOUL_POINTS[stage] ?? {};
  const base = table[clamp(tier, 0, 7)] ?? 0;
  if ( !base && !bonus ) return 0;
  return Math.max(0, base + (bond >= 5 ? 1 : 0) + Math.min(2, flaws) + bonus);
}

/** Price of a list of effects. The best Affinity is 1 cheaper (at least 1), once per Release. */
export function effectsPrice(effects, affinity=[]) {
  const names = new Set(affinity);
  let total = 0;
  let discount = 0;
  for ( const e of effects ) {
    total += e.cost;
    if ( names.has(e.name) && e.cost > 1 ) discount = 1;
  }
  return total - discount;
}

/** Stamina price of a Release. Rising Heat lowers it to 1 at the least. */
export function releaseCost(stage, { heat=0, firstTime=false, free=false, extra=0 }={}) {
  if ( firstTime || free ) return 0;
  const base = { first: 1, second: 3, final: 5 }[stage] ?? 0;
  return Math.max(1, base - heat) + extra;
}

/** Upkeep per turn. `turns` counts the turns since the activation, starting with 1. */
export function releaseUpkeep(stage, control=1, turns=1) {
  if ( stage === "second" ) return control === 0 ? 2 : (control === 2 && turns <= 2) ? 0 : 1;
  if ( stage === "final" ) return control === 2 ? 1 : 2;
  return 0;
}

export function releaseRounds(stage, control=1, { hourglass=false }={}) {
  if ( hourglass ) return 3;
  if ( stage === "first" ) return 100;
  if ( (stage === "final") && (control === 0) ) return 3;
  return 10;
}

export function overlayRounds(tier, bonus=0) { return 3 + Math.max(0, tier - 3) + bonus; }
export function overlayPoints(tier) { return tier >= 7 ? 4 : tier >= 5 ? 3 : tier >= 3 ? 2 : 0; }
export function bladePoints(tier) { return clamp(tier, 1, 7) + 1; }

/** Reiryoku price of a Technique. */
export function techniqueCost(rank, { stars=[], override=null }={}) {
  const base = override ?? TECHNIQUE_COST[clamp(rank, 0, 6)];
  const cheaper = stars.filter(s => s === "cost").length * 2;
  return base <= 0 ? 0 : Math.max(1, base - cheaper);
}

/** Split "10d8 + 2" into its parts. */
export function parseDice(formula="") {
  const m = String(formula).match(/^\s*(\d+)d(\d+)(.*)$/);
  return m ? { number: Number(m[1]), faces: Number(m[2]), rest: m[3].trim() } : null;
}

/**
 * Final dice of a Technique.
 * Higher Rank: +3 dice per Rank for an Action, +1 for everything else. Charging adds half as many dice again.
 */
export function techniqueFormula(formula, {
  rank=1, castRank=rank, activation="action", scaling="", stars=[], charged=false, spoken=false, extra=0
}={}) {
  const d = parseDice(formula);
  if ( !d ) return formula || "";
  let n = scaling === "cero" ? CERO_DICE[clamp(castRank, 1, 6)] : d.number;
  if ( scaling !== "cero" ) n += Math.max(0, castRank - rank) * (activation === "action" ? 3 : 1);
  n += stars.filter(s => s === "die").length * (rank >= 4 ? 2 : 1);
  if ( charged ) n += Math.floor(n / 2);
  n += (spoken ? 1 : 0) + extra;
  return `${n}d${d.faces}${d.rest ? ` ${d.rest}` : ""}`;
}

/** Raise a weapon die: d4 > d6 > d8 > d10 > d12 > 2d8 > 2d10; pools raise their faces. */
export function stepDice(number, faces, steps=0) {
  for ( let i = 0; i < steps; i++ ) {
    if ( number === 1 && faces === 12 ) { number = 2; faces = 8; }
    else if ( faces < 12 ) faces += 2;
    else number += 1;
  }
  return { number, faces };
}

export function clashModifier({ ownRank=1, otherRank=1, ownTier=0, otherTier=0, charged=false, bonus=0 }) {
  return (Math.max(0, ownRank - otherRank) * 2) + (Math.max(0, ownTier - otherTier) * 3) + (charged ? 2 : 0) + bonus;
}

export function clashResult(margin) {
  if ( margin === 0 ) return { conditions: [], push: 20, tie: true };
  const m = Math.abs(margin);
  if ( m >= 10 ) return { conditions: ["staggered"], launch: 30, tie: false };
  if ( m >= 5 ) return { conditions: ["staggered"], tie: false };
  return { conditions: [], tie: false };
}

export function sensingRange(tier) {
  return ["—", "300 ft.", "1 mile", "10 miles", "100 miles", "1,000 miles"][tier] ?? "The whole world";
}

/** Which Bond Rank a character starts with at a higher Tier. */
/** Training Checks on free days (Chapter 11). */
export function trainingDC(tier) { return 12 + Math.max(1, num(tier)); }
export function trainingMarks(total, tier, { natural=0, master=false }={}) {
  const margin = num(total) - trainingDC(tier);
  const marks = natural === 20 ? 3 : margin >= 5 ? 2 : margin >= 0 ? 1 : 0;
  return marks ? marks + (master ? 1 : 0) : 0;
}

/** Highest Rank of a Technique a character can learn and use. */
export function highestRank(tier) { return clamp(num(tier), 1, 6); }

export function startingBond(tier) { return tier >= 6 ? 4 : tier >= 4 ? 3 : tier >= 2 ? 2 : 1; }
