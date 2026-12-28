import AdvantageModeField from "../data/fields/advantage-mode-field.mjs";
import * as R from "./rules.mjs";
import { activeStage, applyFeatureScores, classPool, collectBonuses, hasFeature, ID } from "./state.mjs";

const { BooleanField, NumberField, SchemaField, StringField } = foundry.data.fields;
const int = (label, o={}) => new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0, label, ...o });
const derived = (o={}) => new NumberField({ persisted: false, nullable: false, initial: 0, ...o });

function resource(label) {
  return new SchemaField({
    value: int(label), temp: int("BNS.Temp"),
    max: new NumberField({ nullable: true, integer: true, min: 0, initial: null, label: "BNS.MaxOverride" }),
    bonus: new NumberField({ required: true, nullable: false, integer: true, initial: 0, label: "BNS.Bonus" }),
    calculatedMax: derived(), effectiveMax: derived(), pct: derived()
  }, { label });
}

/** Fields shared by characters and NPCs. */
export function bleachAttributes() {
  return {
    reiryoku: resource("BNS.Reiryoku"),
    stamina: resource("BNS.Stamina"),
    resolve: resource("BNS.Resolve"),
    tier: new SchemaField({
      value: new NumberField({ nullable: true, integer: true, min: 0, max: 8, initial: null, label: "BNS.TierOverride" }),
      bonus: new NumberField({ required: true, nullable: false, integer: true, initial: 0, label: "BNS.TierBonus" }),
      held: int("BNS.TierHeld"),
      base: derived(), current: derived()
    }, { label: "BNS.Tier" }),
    soul: new SchemaField({
      race: new StringField({ required: true, initial: "" }),
      ability: new StringField({ required: true, initial: "", label: "BNS.SpiritAbility" }),
      bond: int("BNS.Bond", { min: 1, max: 5, initial: 1 }), marks: int("BNS.BondMarks", { max: 3 }),
      strained: new BooleanField({ required: true, initial: false }),
      breath: int("BNS.DrawBreath"), pool: int("BNS.Pool")
    }),
    release: new SchemaField({
      stage: int("BNS.Release", { max: 3 }), rounds: int(""), turns: int(""), heat: int("BNS.Heat"),
      overlay: int(""), blade: int(""),
      usedSecond: int(""), usedFinal: int(""), usedOverlay: int(""), usedBlade: int(""),
      control: new SchemaField({
        first: int("", { max: 2, initial: 0 }), second: int("", { max: 2, initial: 0 }), final: int("", { max: 2, initial: 0 })
      }),
      done: new SchemaField({
        first: new BooleanField({ required: true, initial: false }), second: new BooleanField({ required: true, initial: false }),
        final: new BooleanField({ required: true, initial: false })
      }),
      firstTime: new BooleanField({ required: true, initial: false })
    })
  };
}

/** Level used for Tier and resources. NPCs use their classes, otherwise their Challenge Rating. */
export function effectiveLevel(system) {
  if ( system.isCharacter ) return Math.max(0, system.details.level ?? 0);
  const cls = Object.values(system.parent.classes ?? {}).reduce((s, c) => s + (c.system.levels ?? 0), 0);
  return cls || Math.min(20, Math.max(0, Math.floor(system.details.cr ?? 0)));
}

export function spiritAbility(system) {
  const own = system.attributes.soul?.ability;
  if ( own && system.abilities[own] ) return own;
  const classes = Object.values(system.parent.classes ?? {}).sort((a, b) => b.system.levels - a.system.levels);
  const from = classes.find(c => c.system.spiritAbilities?.size)?.system.spiritAbilities;
  if ( from ) return Array.from(from).sort((a, b) => (system.abilities[b]?.value ?? 0) - (system.abilities[a]?.value ?? 0))[0];
  return ["wis", "int", "cha"].sort((a, b) => (system.abilities[b]?.value ?? 0) - (system.abilities[a]?.value ?? 0))[0];
}

/** Step 1, before abilities, AC and saving throws are prepared: Tier and the collected bonuses. */
export function prepareTier(system) {
  const actor = system.parent;
  const { tier, release, soul } = system.attributes;
  const level = effectiveLevel(system);
  tier.base = tier.value ?? (hasFeature(actor, "beyond-the-scale") ? 8 : R.baseTier(level));
  const blade = Array.from(actor.items ?? []).find(i => i.flags?.[ID]?.forge?.kind === "sealed" && (release.blade > 0))?.flags[ID].forge;
  const raised = (release.stage >= 2) || ((release.overlay > 0) && (tier.base >= 4))
    || (blade && (blade.bladeTier >= 4) && (blade.loyalty >= 4));
  tier.current = R.currentTier(tier.base, { bonus: Math.max(raised ? 1 : 0, tier.bonus) + Math.min(0, tier.bonus), held: tier.held });
  tier.name = R.TIER_NAMES[tier.current];
  tier.baseName = R.TIER_NAMES[tier.base];
  soul.spirit = spiritAbility(system);
  system.attributes.spellcasting ||= soul.spirit;
  const max = R.abilityMaximum(tier.base);
  for ( const a of Object.values(system.abilities) ) if ( !Number.isFinite(a.max) ) a.max = max;
  applyFeatureScores(system);
  if ( system.skills?.rea && (system._source.skills?.rea?.ability ?? "wis") === "wis" ) system.skills.rea.ability = soul.spirit;
  actor.bleach = collectBonuses(actor);
  if ( actor.bleach.initiativeAdvantage ) AdvantageModeField.setMode(system, "attributes.init.roll.mode", 1);
  if ( actor.bleach.concentrationAdvantage && system.attributes.concentration ) AdvantageModeField.setMode(system, "attributes.concentration.roll.mode", 1);
  if ( hasFeature(actor, "blind-fighter") && system.attributes.senses?.ranges ) system.attributes.senses.ranges.blindsight = Math.max(system.attributes.senses.ranges.blindsight ?? 0, 30);
  if ( hasFeature(actor, "mutation-many-eyes") && system.attributes.senses?.ranges ) system.attributes.senses.ranges.darkvision = Math.max(system.attributes.senses.ranges.darkvision ?? 0, 60);
  if ( actor.bleach.dexSaveAdvantage ) AdvantageModeField.setMode(system, "abilities.dex.save.roll.mode", 1);
}

/** Extra Armor Class formulas. The best one is used. */
export function prepareArmorFormulas(system) {
  const actor = system.parent;
  const ac = system.attributes.ac;
  if ( !ac.calcs?.has?.("unarmored") ) return;
  ac.formulas ??= [];
  const lv = id => actor.classes?.[id]?.system?.levels ?? 0;
  const spirit = system.attributes.soul.spirit;
  const drained = actor.statuses?.has("drained");
  const tier = drained ? 0 : system.attributes.tier.current;
  const add = (ability, label) => ac.formulas.push({ formula: `11 + @abilities.${ability}.mod + ${tier}`, label, armored: false });
  add("dex", _loc("BNS.ArmorReiatsu"));
  if ( lv("blade-master") ) add("str", "Stance of the Blade");
  if ( lv("brawler") ) add("con", "Iron Body");
  if ( lv("spirit-caster") ) add(spirit, "Reiatsu Veil");
  if ( lv("medic") ) add(spirit, "Healer's Calm");
}

/** Step 2, at the end of the preparation: resources, Spirit DC and all numbers of the current form. */
export function prepareSoul(system) {
  const actor = system.parent;
  const a = system.attributes;
  const b = actor.bleach;
  const level = effectiveLevel(system);
  const spirit = system.abilities[a.soul.spirit]?.mod ?? 0;
  const con = system.abilities.con?.mod ?? 0;
  const classes = Object.values(actor.classes ?? {});
  const spellSword = Array.from(actor.items ?? []).some(i => i.system.identifier === "blade-master-path-of-the-spell-sword-two-teachers");
  const list = classes.map(c => ({
    levels: c.system.levels, value: (spellSword && (c.system.identifier === "blade-master")) ? 4 : (c.system.classValue ?? 0)
  }));
  const known = list.reduce((s, c) => s + c.levels, 0);
  if ( known < level ) list.push({ levels: level - known, value: 3 });

  const set = (key, calculated, extra) => {
    const r = a[key];
    r.calculatedMax = Math.max(0, calculated + extra + (r.bonus ?? 0));
    r.effectiveMax = r.max = system._source.attributes?.[key]?.max ?? r.calculatedMax; // token bars need a maximum
    r.pct = r.effectiveMax ? Math.clamp(Math.round((r.value / r.effectiveMax) * 100), 0, 100) : 0;
  };
  set("reiryoku", R.maxReiryoku({ classes: list, level, spirit }), b.reiryoku);
  set("stamina", R.maxStamina({ con, level }), b.stamina);
  set("resolve", system.isCharacter ? 1 : 0, b.resolve);

  // Spirit DC and attack
  const prof = a.prof ?? 0;
  const focus = Array.from(actor.items ?? []).some(i => i.flags?.[ID]?.forge?.kind && i.system.equipped && currentForm(i, actor) === "staff-or-fan");
  a.soul.dc = 8 + prof + spirit + b.dc + (focus ? 1 : 0);
  a.soul.attack = prof + spirit;
  a.soul.mod = spirit;
  a.soul.breathMax = prof + ((a.soul.race || raceItem(actor)) === "quincy" ? 2 : 0) + b.breath;
  if ( a.spell ) { a.spell.dc = a.soul.dc; a.spell.attack = a.soul.attack; }

  // Signature
  const tier = a.tier.current;
  a.soul.signature = tier >= 2 ? `${R.signatureDice(tier, b.signatureExtra)}d${b.signatureFaces}` : "";
  a.soul.signatureCost = R.signatureCost(tier);
  a.soul.poolData = classPool(actor);

  // Armor Class, saving throws, initiative
  if ( Number.isFinite(a.ac?.value) ) {
    a.ac.value += b.ac;
    if ( (a.ac.calc === "natural") && !system.isCharacter ) a.ac.value += tier - a.tier.base;
    if ( Array.from(actor.items ?? []).some(i => i.flags?.[ID]?.forge && i.system.equipped && currentForm(i, actor) === "shield") ) a.ac.value += 1;
  }
  const save = Math.floor(tier / 2) + b.saves;
  a.soul.saveBonus = save;
  for ( const abl of Object.values(system.abilities) ) {
    if ( Number.isFinite(abl.save?.value) ) abl.save.value += save;
  }
  if ( b.initiative && Number.isFinite(a.init?.total) ) a.init.total += b.initiative;

  // Movement
  const speeds = a.movement?.speeds ?? {};
  let walk = speeds.walk ?? 0;
  if ( walk > 0 ) {
    walk = Math.floor((walk + b.speed) * b.speedMultiplier);
    if ( actor.statuses?.has("pressured") ) walk = Math.floor(walk / 2);
    if ( actor.getFlag?.(ID, "charging") ) walk = Math.floor(walk / 2);
    speeds.walk = walk;
    if ( (tier >= 2) && !actor.statuses?.has("drained") ) {
      speeds.fly = Math.max(speeds.fly ?? 0, b.flyDouble ? walk * 2 : walk);
      a.movement.hover = true;
      if ( b.flyBonus ) speeds.fly += b.flyBonus;
    }
    else if ( b.flyBonus ) speeds.fly = Math.max(speeds.fly ?? 0, walk);
  }

  // Resistances
  for ( const t of b.resist ) system.traits?.dr?.value?.add?.(t);
  for ( const t of b.immune ) system.traits?.di?.value?.add?.(t);
  a.release.active = activeStage(actor);
}

function raceItem(actor) {
  for ( const i of actor.items ?? [] ) if ( i.type === "race" ) return i.flags?.[ID]?.race ?? i.system.identifier;
  return "";
}

/** Form a weapon has right now, by the running stage. */
export function currentForm(item, actor=item.actor) {
  const f = item.flags?.[ID]?.forge;
  if ( !f ) return "";
  if ( f.kind !== "spirit" || !actor ) return f.form;
  const stage = activeStage(actor);
  let form = f.form;
  for ( let i = 1; i <= stage; i++ ) form = f.forms?.[R.STAGES[i]] || form;
  return form;
}
