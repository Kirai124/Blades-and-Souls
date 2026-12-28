/**
 * What the Effects of a Spirit Weapon do on their own (`PASSIVE`) and what their button does (`USE`).
 * Everything not listed stays descriptive and is resolved at the table.
 *
 * USE keys: cost 1 = Signature Cost, 0.5 = half of it. sig = share of the Signature Dice ("max" = maximum of all dice).
 * dice(t) = dice by Current Tier, flat(t) = fixed value. kind: damage | heal | reduce | none.
 */
export const PASSIVE = {
  "charged-edge": (b, { tier, count, has }) => { b.flat += tier * (count + (has("condensed-power") ? 1 : 0)); },
  "long-reach": b => { b.reach += 10; b.rangeMultiplier *= 2; },
  "condensed-power": b => { b.signatureFaces = 10; },
  "unstoppable": b => { b.pierce = true; },
  "shell": (b, { count }) => { b.ac += count; },
  "second-skin": (b, { choice }) => { if ( choice ) b.resist.add(choice); },
  "regrowth": (b, { tier }) => { b.regenHP += tier * 2; },
  "elemental-body": b => { ["bludgeoning", "piercing", "slashing"].forEach(t => b.resist.add(t)); },
  "light-step": b => { b.speed += 20; },
  "wings": b => { b.flyDouble = true; },
  "velocity": b => { b.dexSaveAdvantage = true; },
  "giants-arm": b => { b.dieSteps += 1; },
  "beast-form": (b, { tier }) => { b.tempOnRelease += 5 * tier; },
  "fury": (b, { tier, hpPct }) => { b.flat += tier * (hpPct < 25 ? 3 : hpPct < 50 ? 2 : hpPct < 75 ? 1 : 0); },
  "titan": (b, { tier }) => { b.tempOnRelease += 10 * tier; b.reach += 10; b.weaponDice += 2; },
  "living-armor": (b, { tier }) => { b.ac += 2; b.reduce += tier; b.freeStep = true; },
  "steady-breath": (b, { tier }) => { b.staminaOnRelease += Math.ceil(tier / 2); }
};

export const USE = {
  "aftershock": { flat: t => 3 * t },
  "signature-wave": { cost: 1, sig: 1, save: "dex", half: true, area: "100 ft. line or 60 ft. cone" },
  "signature-strike": { cost: 1, sig: 0.5, hit: true },
  "delayed-wound": { flat: t => 4 * t, weaponDie: true, hit: true },
  "death-mark": { sig: "max", hit: true },
  "thousand-blades": { cost: 1, sig: 1, save: "dex", half: true, area: "any creatures within 60 ft." },
  "world-cutter": { sig: 1, hit: true, ignoreGap: true },
  "answering-shield": { cost: 0.5, sig: 0.5, kind: "reduce" },
  "reflect": { clash: true },
  "trail": { flat: t => 3 * t },
  "domain": { flat: t => 2 * t },
  "sky-turned": { dice: t => `${2 * t}d8`, save: "dex" },
  "sealed-stage": { save: "cha" },
  "fighting-companion": { dice: t => `${t}d10` },
  "swarm": { dice: t => `${t}d8`, save: "dex", half: true },
  "guardian-giant": { dice: t => `${2 * t}d8`, save: "dex", half: true },
  "army-of-the-dead": { dice: t => `1d10 + ${2 * t}` },
  "chains": { cost: 0.5, save: "dex", conditions: ["bound"] },
  "paralyzing-cut": { save: "con" },
  "drain": { drain: t => 2 * t, hit: true },
  "puppet-strings": { cost: 1, save: "wis" },
  "seal": { save: "cha", sealRelease: true },
  "stolen-sense": { save: "wis" },
  "upside-down": { save: "wis" },
  "borrowed-pain": { save: "cha" },
  "drag": { hit: true },
  "burden": { hit: true },
  "mending-touch": { cost: 0.5, kind: "heal", dice: t => `${t}d8`, spirit: true },
  "undo-the-wound": { cost: 1, kind: "heal", sig: 1 },
  "sun-over-the-battlefield": { kind: "heal", flat: t => 2 * t },
  "steady-breath": null
};

/** Effects that only need their text in the chat still get a button. */
export function useOf(id) { return USE[id] ?? {}; }

/** Free bonuses of the Shapes, Kinds, Forms of Completion and Schriften that can be calculated. */
export const EXTRAS = {
  // Bankai Shapes
  "colossus": (b, { has }) => { if ( !["fighting-companion", "guardian-giant", "swarm", "army-of-the-dead"].some(has) ) b.reach += 10; },
  "compression": b => { b.speed += 20; },
  "regalia": b => { b.ac += 1; },
  "ritual": (b, { turns }) => { b.dc += Math.min(3, turns); },
  // Shapes of a Resurreccion
  "predator": b => { b.speed += 20; b.once.push({ id: "predator", label: "Predator", formula: "1d8" }); },
  "winged": b => { b.flyDouble = true; },
  "armored": b => { b.ac += 1; },
  "many-limbed": b => { b.reach += 5; },
  // Forms of Completion
  "embrace": b => { b.ac += 1; },
  "stage": b => { b.saves += 1; },
  "level-up": (b, { turns }) => { b.attack += Math.min(3, turns); b.flat += Math.min(3, turns); },
  "overdrive": b => { b.speedMultiplier *= 2; },
  // Kinds of Fullbring
  "weapon": (b, { tier }) => { b.once.push({ id: "kind-weapon", label: "Kind: Weapon", formula: String(tier) }); },
  "garment": b => { b.ac += 1; },
  "vehicle": b => { b.speed += 30; }
};

export const SCHRIFT = {
  h: (b, { tier }) => { b.once.push({ id: "heat", label: "The Heat", formula: String(2 * tier), type: "fire" }); b.resist.add("fire"); b.immune.add("cold"); },
  p: b => { b.meleeDice += 1; },
  s: (b, { tier }) => { b.regenHP += tier; b.once.push({ id: "superstar", label: "The Superstar", formula: "1d8" }); }
};
