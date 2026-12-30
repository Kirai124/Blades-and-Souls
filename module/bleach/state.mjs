import FORGE from "./forge-data.mjs";
import * as R from "./rules.mjs";
import { EXTRAS, PASSIVE, SCHRIFT } from "./effects.mjs";

export const ID = "blades-and-souls";
export const RACES = {
  "soul-reaper": {
    label: "Soul Reaper", icon: "soul-reaper", step: "Shunpo", weapon: "Zanpakuto",
    releases: { first: "Shikai", second: "Bankai", final: "True Bankai" }, bond: "Harmony",
    shapeKey: "bankaiShapes", shapeLabel: "Bankai Shape"
  },
  quincy: {
    label: "Quincy", icon: "quincy", step: "Hirenkyaku", weapon: "Spirit Bow",
    releases: { first: "Spirit Weapon", second: "Vollständig", final: "Crowned Form" }, bond: "Discipline",
    shapeKey: "schriften", shapeLabel: "Schrift"
  },
  hollow: {
    label: "Hollow", icon: "hollow", step: "Sonido", weapon: "Body",
    releases: { first: "Partial Release", second: "Resurrección", final: "Segunda Etapa" }, bond: "Hunger's Name",
    shapeKey: "beastShapes", shapeLabel: "Shape of the Beast"
  },
  fullbringer: {
    label: "Fullbringer", icon: "fullbringer", step: "Bringer Light", weapon: "Beloved Object",
    releases: { first: "Fullbring", second: "Complete Fullbring", final: "Whole Heart" }, bond: "Memory",
    shapeKey: "completions", shapeLabel: "Form of Completion"
  }
};
export const BOND_NAMES = ["", "Silence", "Name", "Trust", "Unity", "One Soul"];
export const CONTROL_NAMES = ["Raw", "Steady", "Mastered"];
export const LOYALTY_NAMES = ["Its jailer", "Prey", "A bargain", "Worthy", "A partner", "Family"];

const byId = list => new Map(list.map(e => [e.id, e]));
export const DATA = Object.fromEntries(Object.entries(FORGE).map(([k, v]) => [k, byId(v)]));
export { FORGE };

/** Items of an actor that carry a forge. */
export function forgeOf(item) { return item?.flags?.[ID]?.forge ?? null; }
export function findForge(actor, kind) {
  let fallback = null;
  for ( const item of actor?.items ?? [] ) {
    const f = forgeOf(item);
    if ( f?.kind !== kind ) continue;
    if ( item.system.equipped ) return item;
    fallback ??= item;
  }
  return fallback;
}

export function hasFeature(actor, identifier) {
  for ( const i of actor?.items ?? [] ) if ( (i.system?.identifier === identifier) && ((i.type === "feat") || (i.type === "race")) ) return true;
  return false;
}
export function countFeature(actor, identifier) {
  let n = 0;
  for ( const i of actor?.items ?? [] ) if ( i.system?.identifier === identifier ) n++;
  return n;
}

/** What a player has chosen for a feature (Weapon Devotion: which form, Quiet Soul: which ability ...). */
export function choiceOf(item) { return item?.flags?.[ID]?.choice ?? {}; }
export function choiceFor(actor, identifier) {
  for ( const i of actor?.items ?? [] ) if ( (i.system?.identifier === identifier) && i.flags?.[ID]?.choice ) return i.flags[ID].choice;
  return null;
}

/** Feats that raise an ability score by 1. With more than one entry the player chooses. */
export const RAISES = {
  "bare-hands": ["str", "dex"], "blind-fighter": ["wis"], "ceremonial-burial": ["wis", "cha"], "collector-of-light": ["dex", "wis"], "dirty-tricks": ["dex", "cha"],
  "leash-of-reason": ["wis"], "loud-heart": ["cha"], "old-friends-everywhere": ["int", "cha"], "quiet-soul": ["dex", "wis"], "steady-mind": ["int", "wis", "cha"], tinkerer: ["int"]
};

/** Ability scores and skills that come from features. They are added on top of what is written on the sheet. */
export function applyFeatureScores(system) {
  const actor = system.parent;
  const raise = (id, amount, max=0) => {
    const a = system.abilities[id];
    if ( !a ) return;
    if ( max ) a.max = Math.max(a.max ?? 0, max);
    a.value = Math.min(Math.max(a.max ?? 30, a.value), a.value + amount);
  };
  for ( const item of actor.items ?? [] ) {
    if ( item.type !== "feat" ) continue;
    const id = item.system.identifier;
    const c = choiceOf(item);
    if ( RAISES[id] ) raise(RAISES[id].length === 1 ? RAISES[id][0] : c.ability, 1);
    if ( id === "beyond-the-scale" ) {
      for ( const a of Object.values(system.abilities) ) a.max = Math.max(a.max ?? 0, 32);
      for ( const a of c.abilities ?? [] ) raise(a, 2, 32);
    }
    if ( id === "brawler-beyond-flesh" ) for ( const a of ["str", "con"] ) raise(a, 2, 32);
    if ( (id === "medic-healers-calm") && system.skills?.med ) system.skills.med.value = Math.max(system.skills.med.value, 1);
    for ( const s of c.skills ?? [] ) if ( system.skills?.[s] ) system.skills[s].value = Math.max(system.skills[s].value, 1);
    if ( c.expertise && system.skills?.[c.expertise] ) system.skills[c.expertise].value = 2;
  }
}

const ARMOR = ["light", "medium", "heavy"];
export function wears(actor) {
  const worn = Array.from(actor.items ?? []).filter(i => (i.type === "equipment") && i.system.equipped).map(i => i.system.type?.value);
  return { armor: worn.some(t => ARMOR.includes(t)), shield: worn.includes("shield") };
}
export function weaponsInHand(actor) { return Array.from(actor.items ?? []).filter(i => (i.type === "weapon") && i.system.equipped).length; }

/** Race id of an actor: the race item, otherwise the forge of the weapon, otherwise the NPC setting. */
export function raceOf(actor) {
  const own = actor?.system?._source?.attributes?.soul?.race || actor?.system?.attributes?.soul?.race;
  if ( own && RACES[own] ) return own;
  for ( const i of actor?.items ?? [] ) {
    if ( i.type === "race" ) {
      const id = i.flags?.[ID]?.race ?? i.system.identifier;
      if ( RACES[id] ) return id;
    }
  }
  return forgeOf(findForge(actor, "spirit"))?.race || "";
}
/** Is the hidden form of a hybrid in control right now? */
export function isLost(actor) { return !!forgeOf(sleepingSoul(actor))?.lost?.active; }

export function sleepingSoul(actor) {
  for ( const i of actor?.items ?? [] ) if ( i.type === "subrace" ) return i;
  return null;
}

export function aspectOf(forge) {
  if ( !forge ) return null;
  if ( forge.aspect === "custom" ) return {
    id: "custom", name: forge.custom?.name || "Own Aspect", type: forge.custom?.type || "force",
    gift: forge.custom?.gift ?? "", affinity: [forge.custom?.affinity1, forge.custom?.affinity2].filter(Boolean)
  };
  return DATA.aspects.get(forge.aspect) ?? null;
}

export function pointsFor(actor, forge, stage, tier=actor?.system?.attributes?.tier?.base ?? 0) {
  const bond = actor?.system?.attributes?.soul?.bond ?? 1;
  const flaws = (forge.flaws?.[stage] ?? []).reduce((s, id) => s + (DATA.flaws.get(id)?.points ?? 0), 0);
  if ( stage === "blade" ) return R.bladePoints(forge.bladeTier ?? 1) + Math.min(2, flaws) + (forge.adjust?.blade ?? 0);
  if ( stage === "overlay" ) return R.overlayPoints(tier) + (forge.adjust?.overlay ?? 0);
  let bonus = Number(forge.adjust?.[stage] ?? 0);
  if ( forge.special === "late-riser" ) bonus += 2;
  if ( stage === "first" ) {
    if ( hasFeature(actor, "deeper-name") ) bonus += 1;
    if ( forge.special === "forbidden-name" ) bonus += 1;
    if ( forge.nature === "the-sleepless" ) bonus -= 2;
  }
  if ( (stage === "second") && hasFeature(actor, "greater-name") ) bonus += 1;
  if ( tier < R.STAGE_NEEDS[stage].tier ) return 0;
  return R.soulPoints(stage, tier, { bond, flaws, bonus });
}

export function priceFor(forge, stage) {
  const effects = (forge.effects?.[stage] ?? []).map(id => DATA.effects.get(id)).filter(Boolean);
  const affinity = ["blade", "overlay"].includes(stage) ? [] : aspectOf(forge)?.affinity;
  return R.effectsPrice(effects, affinity);
}

/** Highest stage that is running right now. "The Sleepless" never leaves the First Release. */
export function activeStage(actor) {
  const stage = actor.system.attributes.release?.stage ?? 0;
  if ( stage ) return stage;
  const f = forgeOf(findForge(actor, "spirit"));
  return (f?.nature === "the-sleepless") && ((actor.system.attributes.tier?.base ?? 0) >= 2) ? 1 : 0;
}

/** All Effects that work right now, with their source. */
export function activeEffects(actor) {
  const out = [];
  const add = (item, stage, ids, source) => {
    const forge = forgeOf(item);
    const aspect = aspectOf(forge);
    for ( const id of ids ?? [] ) {
      const effect = DATA.effects.get(id);
      if ( !effect ) continue;
      const known = out.find(e => (e.effect === effect) && (e.itemId === item.id) && (e.stage === stage));
      if ( known ) known.count++;
      else out.push({ effect, itemId: item.id, stage, source, count: 1, type: aspect?.type ?? "force", choice: forge.choices?.[id] });
    }
  };
  const release = actor.system.attributes.release ?? {};
  const weapon = findForge(actor, "spirit");
  if ( weapon ) {
    const f = forgeOf(weapon);
    const stage = activeStage(actor);
    for ( let i = 1; i <= stage; i++ ) add(weapon, R.STAGES[i], f.effects?.[R.STAGES[i]], RACES[f.race]?.releases[R.STAGES[i]] ?? R.STAGES[i]);
    if ( !stage && f.always && hasFeature(actor, "even-while-it-sleeps") ) add(weapon, "first", [f.always], "Even While It Sleeps");
  }
  const blade = findForge(actor, "sealed");
  if ( blade ) {
    const f = forgeOf(blade);
    if ( release.blade > 0 ) add(blade, "blade", f.effects?.blade, blade.name);
    else if ( blade.system.equipped && f.leak ) add(blade, "blade", [f.leak], blade.name);
  }
  const soul = sleepingSoul(actor);
  if ( soul && (release.overlay > 0) ) add(soul, "overlay", forgeOf(soul)?.effects?.overlay, DATA.overlays.get(soul.system.parentRace)?.name ?? "Overlay");
  return out;
}

export function emptyBonuses() {
  return {
    ac: 0, attack: 0, flat: 0, dieSteps: 0, weaponDice: 0, meleeDice: 0, reach: 0, rangeMultiplier: 1, speed: 0, speedMultiplier: 1,
    flyDouble: false, dc: 0, saves: 0, reduce: 0, hierro: 0, hierroTechniques: false, armorReduction: 0, regenHP: 0, regenReiryoku: 0,
    tempOnRelease: 0, staminaOnRelease: 0, healing: 0, resist: new Set(), immune: new Set(), once: [], signatureFaces: 8,
    signatureExtra: 0, pierce: false, freeStep: false, dexSaveAdvantage: false, stamina: 0, reiryoku: 0, initiative: 0, resolve: 0, hp: 0,
    unarmed: null, clash: 0, known: 0, pressure: 0, breath: 0, rangeHalf: false, initiativeAdvantage: false, concentrationAdvantage: false, sources: []
  };
}

/** Everything the current state of an actor adds to its numbers. */
export function collectBonuses(actor) {
  const b = emptyBonuses();
  const { attributes, details, abilities } = actor.system;
  const tier = attributes.tier?.current ?? 0;
  const base = attributes.tier?.base ?? 0;
  const level = Math.max(0, details.level ?? 0);
  const hp = attributes.hp ?? {};
  const hpPct = hp.max ? ((hp.value ?? 0) / hp.max) * 100 : 100;
  const release = attributes.release ?? {};
  const turns = release.turns ?? 0;
  const race = raceOf(actor);
  const effects = activeEffects(actor);
  const has = id => effects.some(e => e.effect.id === id);

  // Permanent race, feat and equipment bonuses
  if ( hasFeature(actor, "hollow-hierro") || (race === "hollow") ) b.hierro = 2 * tier;
  if ( hasFeature(actor, "hollow-evolution-5") ) b.hierroTechniques = true;
  if ( hasFeature(actor, "fullbringer-human-heart") ) b.resolve += 1;
  if ( hasFeature(actor, "fullbringer-evolution-4") ) b.ac += 1;
  if ( hasFeature(actor, "mutation-stone-hide") ) b.ac += 1;
  b.speed += 10 * countFeature(actor, "art-hoho");
  b.reiryoku += level * countFeature(actor, "art-kido");
  const zanjutsu = countFeature(actor, "art-zanjutsu");
  b.attack += zanjutsu;
  b.dieSteps += zanjutsu;
  if ( hasFeature(actor, "deep-lake") ) b.reiryoku += 2 * level;
  if ( hasFeature(actor, "iron-lungs") ) b.stamina += 3 + [3, 5, 7].filter(t => base >= t).length;
  if ( hasFeature(actor, "restless-feet") ) b.speed += 10;
  if ( hasFeature(actor, "thick-skin") ) b.hp += 2 * level;
  if ( hasFeature(actor, "division-11") ) b.hp += 2 * level;
  if ( hasFeature(actor, "hollow-evolution-2") ) b.hp += 2 * level;
  if ( hasFeature(actor, "first-to-move") ) b.initiative += 5;
  if ( hasFeature(actor, "duelists-eye") ) b.clash += 2;
  const { armor, shield } = wears(actor);
  const lvl = id => actor.classes?.[id]?.system?.levels ?? 0;
  if ( !armor && hasFeature(actor, "untouchable") ) b.ac += 1;
  if ( !armor && !shield && hasFeature(actor, "phantom-unburdened") ) b.ac += lvl("phantom") >= 10 ? 2 : 1;
  if ( weaponsInHand(actor) >= 2 ) b.ac += ["two-hands-two-ideas", "blade-master-path-of-two-blades-crossed-steel"].filter(f => hasFeature(actor, f)).length;
  if ( hasFeature(actor, "loud-heart") ) b.resolve += 1;
  if ( hasFeature(actor, "brawler-style-of-the-mountain-rooted") ) b.hp += level;
  if ( hasFeature(actor, "overwhelming-presence") ) b.pressure += 2;
  if ( hasFeature(actor, "war-breath") ) b.breath += 2;
  if ( hasFeature(actor, "long-shot") ) b.rangeHalf = true;
  if ( hasFeature(actor, "steady-mind") ) b.concentrationAdvantage = true;
  if ( hasFeature(actor, "phantom-before-the-thought") ) b.initiativeAdvantage = true;
  if ( hasFeature(actor, "medic-calling-of-the-mad-chemist-no-antidote") ) b.immune.add("poison");
  if ( hasFeature(actor, "mutation-wings") ) b.flyBonus = 20;
  b.known += (hasFeature(actor, "quick-learner") ? 2 : 0) + countFeature(actor, "art-kido") + (hasFeature(actor, "brawler-style-of-the-thunder-fist-charged-skin") ? 1 : 0)
    + (hasFeature(actor, "blade-master-path-of-the-spell-sword-two-teachers") ? 2 : 0) + (hasFeature(actor, "perk-academy-student-exam-knowledge") ? 1 : 0)
    + (hasFeature(actor, "spirit-caster-wide-knowledge") ? [2, 6, 10, 14, 18].filter(n => lvl("spirit-caster") >= n).length : 0);
  if ( hasFeature(actor, "sharper-signature") ) b.signatureExtra += base >= 5 ? 2 : 1;
  // Training Boons
  const modOf = id => Math.floor(((abilities?.[id]?.value ?? 10) - 10) / 2);
  const main = Object.values(actor.classes ?? {}).sort((a, b) => b.system.levels - a.system.levels)[0];
  b.hp += countFeature(actor, "boon-body") * Math.max(1, (Number(String(main?.system.hd?.denomination ?? "d8").slice(1)) || 8) + modOf("con"));
  b.reiryoku += countFeature(actor, "boon-soul") * Math.max(1, (main?.system.classValue ?? 3) + modOf(attributes.soul?.spirit));
  b.stamina += 2 * countFeature(actor, "boon-breath");
  b.speed += 5 * countFeature(actor, "boon-step");
  for ( const item of actor.items ?? [] ) {
    const flags = item.flags?.[ID] ?? {};
    if ( flags.reduction && item.system.equipped ) b.armorReduction = Math.max(b.armorReduction, flags.reduction);
    if ( flags.bonus && item.system.equipped ) for ( const [k, v] of Object.entries(flags.bonus) ) if ( typeof b[k] === "number" ) b[k] += v;
  }

  // Classes
  const lv = id => actor.classes?.[id]?.system?.levels ?? 0;
  const scale = (l, table) => Object.entries(table).reduce((v, [k, x]) => l >= Number(k) ? x : v, 0);
  if ( lv("blade-master") ) b.flat += scale(lv("blade-master"), { 1: 1, 5: 3, 9: 5, 13: 7, 17: 10 });
  if ( lv("phantom") && !armor && !shield ) b.speed += scale(lv("phantom"), { 1: 10, 6: 20, 11: 30, 16: 40 });
  if ( hasFeature(actor, "blade-master-path-of-the-wall-patience") ) b.ac += 1;
  const hakuda = countFeature(actor, "art-hakuda") + (hasFeature(actor, "mutation-claws") ? 1 : 0);
  const fists = lv("brawler") ? scale(lv("brawler"), { 1: 1, 5: 2, 11: 3, 17: 4 }) + (hakuda ? 1 : 0) : (hakuda ? (countFeature(actor, "art-hakuda") > 1 ? 3 : 1) : 0);
  const bare = hasFeature(actor, "bare-hands") ? 1 : 0;
  const steps = ["1d4", "1d8", "1d10", "2d6", "2d8", "2d10"];
  if ( fists || bare ) b.unarmed = steps[Math.min(5, fists + bare)];

  // Gifts that are numbers
  const mainForge = forgeOf(findForge(actor, "spirit"));
  if ( mainForge?.aspect === "lightning" ) b.initiative += 5;
  if ( mainForge?.form === "rapier" ) b.clash += 1;
  if ( [mainForge?.despair, choiceFor(actor, "second-despair")?.despair].includes("fear") ) b.initiative += tier;

  // Release
  const weapon = findForge(actor, "spirit");
  const forge = forgeOf(weapon);
  const stage = activeStage(actor);
  const ctx = { tier, hpPct, turns, has };
  if ( forge && stage ) {
    if ( forge.nature === "the-blade" ) { b.attack += 1; b.dieSteps += 1; }
    if ( forge.nature === "the-wall" ) b.tempOnRelease += 5 * tier;
    if ( forge.nature === "the-healer" ) b.healing += 2 * tier;
    const fr = forge.race || race;
    if ( fr === "fullbringer" ) for ( const k of forge.kinds ?? [] ) EXTRAS[k]?.(b, ctx);
    if ( fr === "quincy" ) for ( const s of forge.schriften ?? [] ) SCHRIFT[s]?.(b, ctx);
    if ( stage >= 2 ) {
      if ( fr === "quincy" ) { b.flyDouble = true; b.regenReiryoku += tier; }
      else for ( const s of (forge.shapes ?? []).slice(0, stage - 1) ) EXTRAS[s]?.(b, ctx);
    }
  }
  if ( release.overlay > 0 ) {
    const soul = sleepingSoul(actor)?.system.parentRace;
    if ( soul === "hollow" ) b.hierro = Math.max(b.hierro, 2 * tier);
    if ( soul === "quincy" ) b.regenReiryoku += tier;
  }
  if ( (release.blade > 0) && forgeOf(findForge(actor, "sealed"))?.evolutions?.includes("iron-hunger") ) b.hierro = Math.max(b.hierro, 2 * tier);
  for ( const e of effects ) {
    if ( PASSIVE[e.effect.id] ) {
      PASSIVE[e.effect.id](b, { ...ctx, count: e.count, choice: e.choice });
      b.sources.push(e.effect.name);
    }
  }

  // Counters
  const pool = attributes.soul?.pool ?? 0;
  if ( lv("brawler") ) b.momentum = pool;
  if ( actor.getFlag?.(ID, "arterie") ) b.techniqueDie = 1;
  return b;
}

/** Class counter shown on the sheet. */
export function classPool(actor) {
  const lv = id => actor.classes?.[id]?.system?.levels ?? 0;
  const scale = (l, t) => Object.entries(t).reduce((v, [k, x]) => l >= Number(k) ? x : v, 0);
  const t = { 2: 2, 5: 3, 9: 4, 13: 5, 17: 6 };
  const list = [
    ["blade-master", "Edge", scale(lv("blade-master"), t), 0],
    ["spirit-caster", "Shaping", scale(lv("spirit-caster"), { 1: 2, 5: 3, 9: 4, 13: 5, 17: 6 }), 1],
    ["brawler", "Momentum", scale(lv("brawler"), t), 0],
    ["medic", "Vital Pool", lv("medic") * 10, 1]
  ].filter(([id, , max]) => lv(id) && max).sort((a, c) => lv(c[0]) - lv(a[0]));
  const [id, label, max, refills] = list[0] ?? [];
  return id ? { id, label, max, refills: !!refills, value: Math.min(max, actor.system.attributes.soul?.pool ?? 0) } : null;
}

/** Flaws that still hurt. No More Weakness removes one and keeps its point. */
export function flawsOf(actor, forge, stage) {
  const gone = choiceFor(actor, "no-more-weakness");
  return (forge?.flaws?.[stage] ?? []).filter(id => !((gone?.stage === stage) && (gone?.flaw === id)));
}
