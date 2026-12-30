import * as R from "./rules.mjs";
import {
  activeEffects, aspectOf, BOND_NAMES, choiceFor, CONTROL_NAMES, DATA, findForge, flawsOf, forgeOf, hasFeature, ID, LOYALTY_NAMES, raceOf, RACES, sleepingSoul
} from "./state.mjs";
import { useOf } from "./effects.mjs";
import * as W from "./workflows.mjs";
import { openForge, SoulForge } from "./soul-forge.mjs";
import { ask, sign } from "./chat.mjs";
import * as TR from "./training.mjs";
import { chooseFor, openChoices } from "./features.mjs";
import { createWeapon } from "./create.mjs";
import { isOwnPicture, pickFile, showPicture } from "./media.mjs";
import { bossOf, riseBoss } from "./boss.mjs";

const T = `systems/${ID}/templates/bleach/`;
const TextEditor = foundry.applications.ux.TextEditor.implementation;
const pips = (max, value) => Array.fromRange(max, 1).map(n => ({ n, on: n <= value }));
const label = k => game.i18n.localize(k);

/** A Release appears as soon as the Base Tier allows it, or when the character has already used it. */
export function stageKnown(actor, stage) {
  const { tier, release } = actor.system.attributes;
  const id = R.STAGES[stage];
  const late = (stage === 1) && (forgeOf(findForge(actor, "spirit"))?.special === "late-riser") ? 1 : 0;
  return (tier.base >= R.STAGE_NEEDS[id].tier + late) || (release.stage >= stage) || !!release.done?.[id];
}

/** The values every part of the sheet needs. */
export function soulContext(actor) {
  const a = actor.system.attributes;
  const race = raceOf(actor);
  const info = RACES[race];
  const r = a.release;
  const names = info?.releases ?? { first: "First Release", second: "Second Release", final: "Final Release" };
  const weapon = findForge(actor, "spirit");
  const forge = forgeOf(weapon);
  const blade = findForge(actor, "sealed");
  const soul = sleepingSoul(actor);
  const stages = [{ stage: 0, label: label("BNS.Sealed"), on: !r.stage && !(r.blade > 0) }];
  for ( const [i, id] of [[1, "first"], [2, "second"], [3, "final"]] ) {
    if ( !stageKnown(actor, i) ) continue; // A Release that still sleeps does not appear
    stages.push({ stage: i, label: forge?.names?.[id] || names[id], sub: names[id], on: r.stage === i });
  }
  return {
    race, raceLabel: info?.label ?? "", raceIcon: info ? `systems/${ID}/assets/races/${info.icon}.webp` : `systems/${ID}/assets/icons/soul.svg`,
    tier: a.tier, raised: a.tier.current > a.tier.base, lowered: a.tier.current < a.tier.base,
    reiryoku: a.reiryoku, stamina: a.stamina, resolve: { ...a.resolve, pips: pips(Math.max(a.resolve.effectiveMax, a.resolve.value), a.resolve.value) },
    dc: a.soul.dc, attack: sign(a.soul.attack ?? 0), spirit: CONFIG.DND5E.abilities[a.soul.spirit]?.label ?? "",
    signature: a.soul.signature, signatureCost: a.soul.signatureCost, bond: { name: BOND_NAMES[a.soul.bond], race: info?.bond ?? "Bond", pips: pips(5, a.soul.bond), marks: pips(3, a.soul.marks), strained: a.soul.strained },
    release: r, stages, weapon, forge, blade, sealed: forgeOf(blade), soul, awake: !!soul?.system.awakened, topRank: R.highestRank(a.tier.base), overlay: soul ? DATA.overlays.get(soul.system.parentRace) : null,
    breath: { value: Math.max(0, a.soul.breathMax - a.soul.breath), max: a.soul.breathMax }, pool: a.soul.poolData, step: info?.step ?? "High-Speed Step",
    held: a.tier.held, upkeep: r.stage ? R.releaseUpkeep(R.STAGES[r.stage], r.control[R.STAGES[r.stage]], r.turns + 1) : 0,
    charging: actor.items.get(actor.getFlag(ID, "charging")?.itemId)?.name ?? "", hidden: actor.getFlag(ID, "hidden"),
    guard: actor.getFlag(ID, "guard"), evade: actor.getFlag(ID, "evade"), heat: r.heat
  };
}

/** The Techniques tab. */
export async function techniquesContext(sheet, context) {
  const actor = sheet.actor;
  const groups = {};
  const activation = { action: "Action", bonus: "Bonus", reaction: "Reaction", hit: "On hit", special: "Special" };
  const items = actor.items.filter(i => i.type === "technique").sort((a, b) => (a.system.rank - b.system.rank) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  for ( const item of items ) {
    const s = item.system;
    const stats = W.techniqueStats(actor, item);
    const list = CONFIG.DND5E.techniqueLists[s.list] ?? { label: s.list };
    const f = s.damage || s.healing || s.reduce;
    const dice = R.techniqueFormula(f, { rank: s.rank, castRank: s.rank, activation: s.activation, stars: s.stars, scaling: s.scaling }).replace(" + @spirit", ` + ${stats.mod}`);
    const open = sheet._bnsOpen?.has(item.id);
    (groups[s.list] ??= { id: s.list, label: list.label, order: Object.keys(CONFIG.DND5E.techniqueLists).indexOf(s.list), items: [] }).items.push({
      id: item.id, uuid: item.uuid, name: item.name, img: item.img, rank: s.rank, activation: s.activation, time: activation[s.activation] ?? s.time, range: W.techniqueRange(actor, item).replace(" feet", " ft"),
      dice: dice ? (s.activation === "hit" ? `+${dice}` : dice) : (s.save ? `DC ${stats.dc}` : "—"), price: s.price,
      sub: [s.attack ? `Attack ${sign(stats.attack)}` : "", s.save && dice ? `${CONFIG.DND5E.abilities[s.save]?.label} DC ${stats.dc}` : s.save ? CONFIG.DND5E.abilities[s.save]?.label : "",
        s.conditions.map(W.conditionLabel).join(", "), s.duration !== "Instant" ? s.duration : "", s.chargeable ? "chargeable" : "", s.forbidden ? "forbidden" : ""].filter(Boolean).join(" · "),
      stars: [0, 1, 2].map(i => ({ i, on: i < s.stars.length, tip: s.stars[i] ? label(`BNS.Star.${s.stars[i]}`) : label("BNS.TakeStar") })), open,
      locked: W.isLocked(actor, item), lockTip: game.i18n.format(game.user.isGM ? "BNS.RankLockedGM" : "BNS.RankLocked", { tier: s.rank }), early: item.getFlag(ID, "early"),
      charging: actor.getFlag(ID, "charging")?.itemId === item.id, search: item.name.toLowerCase(),
      text: open ? await TextEditor.enrichHTML(s.description.value ?? "", { relativeTo: item, secrets: actor.isOwner }) : "", unique: s.unique
    });
  }
  context.groups = Object.values(groups).sort((a, b) => a.order - b.order);
  context.bns = soulContext(actor);
  context.known = { value: items.filter(i => (i.system.identifier !== "cero") && !i.getFlag(ID, "boon")).length, max: Math.max(2, 1 + (actor.system.attributes.soul.mod ?? 0)) + Math.max(0, (actor.system.details.level ?? 1) - 1) + (actor.bleach?.known ?? 0) };
  context.technique = sheet._bnsTechnique ?? { filter: "all", search: "" };
  context.chips = [["all", "All"], ["action", "Action"], ["bonus", "Bonus"], ["reaction", "Reaction"], ["hit", "On hit"]].map(([id, l]) => ({ id, label: l, on: context.technique.filter === id }));
  context.maneuvers = [
    ["attack", "BNS.Offense"], ["defense", "BNS.Defense"], ["move", "BNS.Motion"]
  ].map(([kind, l]) => ({ label: label(l), list: Object.entries(W.MANEUVERS).filter(([, m]) => m.kind === kind).map(([id, m]) => ({
    id, icon: m.icon, label: id === "step" ? context.bns.step : label(`BNS.Maneuver.${id}`), cost: m.max ? `1–${m.max}` : m.cost, tip: label(`BNS.ManeuverText.${id}`), on: m.flag && actor.getFlag(ID, m.flag)
  })) }));
  return context;
}

/** The Releases tab. */
export function releasesContext(sheet, context) {
  const actor = sheet.actor;
  const s = context.bns = soulContext(actor);
  const active = activeEffects(actor);
  const row = (id, item, running) => {
    const e = DATA.effects.get(id);
    if ( !e ) return null;
    const u = useOf(id);
    return { id, itemId: item?.id, name: e.name, size: e.size, text: e.text, running, cost: u.cost ? Math.ceil(s.signatureCost * u.cost) : 0, roll: !!(u.sig || u.dice || u.flat || u.save || u.clash || u.drain) };
  };
  const unique = ids => [...new Set(ids ?? [])];
  // What still sleeps stays hidden. The GM can look at it to plan or to wake it early.
  const asleep = [1, 2, 3].filter(stage => !stageKnown(actor, stage));
  const peek = game.user.isGM && !!sheet._bnsAsleep;
  const hiddenOverlay = !!s.soul && !s.awake;
  context.canCreateBlade = game.user.isGM && !s.blade;
  const boss = game.user.isGM ? bossOf(actor) : null;
  context.boss = boss?.ready ? { ...boss, name: s.forge?.names?.second || RACES[s.race]?.releases.second, waiting: boss.on && !boss.used && (s.release.stage < 2) } : null;
  context.asleep = game.user.isGM && (asleep.length || hiddenOverlay) ? { open: peek, count: asleep.length + (hiddenOverlay ? 1 : 0) } : null;
  context.noRelease = asleep.length === 3 ? game.i18n.format("BNS.FirstReleaseAt", { name: s.race ? RACES[s.race].releases.first : "Release", tier: R.STAGE_NEEDS.first.tier }) : "";
  context.stages = [1, 2, 3].filter(stage => peek || !asleep.includes(stage)).map(stage => {
    const info = W.releaseInfo(actor, stage);
    const f = s.forge ?? {};
    const running = active.some(e => e.stage === info.id);
    const shapes = info.race === "quincy" ? (f.schriften ?? []).map(x => DATA.schriften.get(x)) : (f.shapes ?? []).map(x => DATA[RACES[info.race].shapeKey]?.get(x));
    return {
      ...info, running, img: isOwnPicture(f.images?.[info.id]) ? f.images[info.id] : "", voice: !!f.voices?.[info.id], off: actor.system.attributes.tier.base < R.STAGE_NEEDS[info.id].tier, title: info.name || info.label, look: f.looks?.[info.id],
      controls: CONTROL_NAMES.map((l, n) => ({ n, label: l, on: info.control === n })), effects: unique(f.effects?.[info.id]).map(id => row(id, s.weapon, running)).filter(Boolean),
      flaws: flawsOf(actor, f, info.id).map(x => DATA.flaws.get(x)).filter(Boolean),
      extras: stage === 1 ? (f.kinds ?? []).map(k => DATA.fullbringKinds.get(k)).filter(Boolean) : stage === 2 ? shapes.slice(0, 1).filter(Boolean) : shapes.slice(1, 2).filter(Boolean)
    };
  });
  context.aspect = aspectOf(s.forge);
  context.nature = DATA.natures.get(s.forge?.nature);
  context.arrowheads = (s.forge?.arrowheads ?? []).map(x => DATA.arrowheads.get(x)).filter(Boolean);
  context.arrowCost = 2 * Math.max(1, s.tier.current);
  const despairs = [s.forge?.despair, choiceFor(actor, "second-despair")?.despair].map(d => DATA.despairs.get(d)).filter(Boolean);
  context.despair = despairs.length ? { name: despairs.map(d => d.name).join(" and ") } : null;
  context.weaponPicture = isOwnPicture(s.weapon?.img);
  if ( s.soul && (s.awake || peek) ) context.overlayData = {
    hidden: game.user.isGM ? { label: (l => l?.active ? "awake" : !l?.on ? "not prepared" : l.used ? "used" : "ready")(forgeOf(s.soul)?.lost) } : null,
    name: s.overlay?.name, text: s.overlay?.text, awakened: s.soul.system.awakened, id: s.soul.id, itemName: s.soul.name, running: s.release.overlay > 0, left: s.release.overlay,
    points: R.overlayPoints(s.tier.base), effects: unique(forgeOf(s.soul)?.effects?.overlay).map(id => row(id, s.soul, s.release.overlay > 0)).filter(Boolean)
  };
  if ( s.blade ) {
    const f = s.sealed;
    context.bladeData = {
      id: s.blade.id, name: s.blade.name, img: s.blade.img, tier: f.bladeTier ?? 1, running: s.release.blade > 0, left: s.release.blade, dc: R.BLADE_DC[f.bladeTier ?? 1] + (f.asleep ? 2 : 0),
      loyalty: pips(5, f.loyalty ?? 0), loyaltyName: LOYALTY_NAMES[f.loyalty ?? 0], hunger: pips(6, f.hunger ?? 0), wish: f.wish, never: f.never, character: f.character,
      aspect: DATA.aspects.get(f.aspect)?.name, evolutions: (f.evolutions ?? []).map(x => DATA.evolutions.get(x)).filter(Boolean),
      effects: unique(f.effects?.blade).map(id => ({ ...row(id, s.blade, (s.release.blade > 0) || (f.leak === id)), leak: f.leak === id })).filter(x => x.id)
    };
  }
  context.automated = actor.bleach?.sources?.join(", ");
  return context;
}

/** The Inner World tab: who lives there, what is wrong, why do you fight. */
export function worldContext(sheet, context) {
  const actor = sheet.actor;
  const w = actor.getFlag(ID, "world") ?? {};
  const field = (id, l, rows=0) => ({ id, label: l, name: `flags.${ID}.world.${id}`, value: w[id] ?? "", rows });
  const race = raceOf(actor);
  context.bns = soulContext(actor);
  context.world = {
    img: w.img, reason: field("reason", "I draw my blade because ...", 2),
    place: [field("place", "The place", 2), field("sky", "The sky"), field("wrong", "What is wrong with it?", 2), field("change", "What does it look like now?", 3)],
    spirit: [field("spiritName", race === "quincy" ? "The silence" : race === "hollow" ? "The complete Hollow" : race === "fullbringer" ? "The person in the memory" : "The spirit"),
      field("looks", "It looks like", 2), field("voice", "It speaks like"), field("loves", "It loves"), field("wish", "It wants", 2)],
    opposites: [field("agree", "One thing you agree on", 2), field("fight", "One thing you will always fight about", 2)]
  };
  return context;
}

/* -------------------------------------------- */
/*  Actions                                     */
/* -------------------------------------------- */

const own = fn => async function(event, target) {
  if ( !this.actor?.isOwner ) return;
  return fn.call(this, event, target, this.actor);
};
const itemOf = (sheet, target) => sheet.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);

export const BLEACH_ACTIONS = {
  bnsUse: own(function(event, target) { return itemOf(this, target)?.use({ event }); }),
  bnsStar: own(function(event, target) { const item = itemOf(this, target); return item && W.editStar(item, Number(target.dataset.star)); }),
  bnsOpen(event, target) {
    const id = target.closest("[data-item-id]").dataset.itemId;
    this._bnsOpen ??= new Set();
    if ( !this._bnsOpen.delete(id) ) this._bnsOpen.add(id);
    this.render({ parts: ["techniques"] });
  },
  bnsFilter(event, target) {
    this._bnsTechnique = { ...(this._bnsTechnique ?? { search: "" }), filter: target.dataset.id };
    applyTechniqueFilter(this);
  },
  bnsRelease: own(function(event, target, actor) {
    const stage = Number(target.dataset.stage);
    if ( !stage ) return actor.system.attributes.release.blade > 0 ? W.toggleBlade(actor) : W.endRelease(actor);
    return W.activateRelease(actor, stage);
  }),
  bnsControl: own(function(event, target, actor) { return actor.update({ [`system.attributes.release.control.${target.dataset.stage}`]: Number(target.dataset.n) }); }),
  bnsEffect: own(function(event, target, actor) { return W.useEffect(actor, target.dataset.id, target.dataset.itemId); }),
  bnsForge(event, target) {
    const id = target.dataset.itemId;
    if ( id ) return SoulForge.open(this.actor.items.get(id), target.dataset.step);
    return openForge(this.actor, target.dataset.kind || "spirit");
  },
  bnsOverlay: own(function(event, target, actor) { return W.toggleOverlay(actor); }),
  bnsAwaken: own(function(event, target, actor) { const s = sleepingSoul(actor); return s?.update({ "system.awakened": !s.system.awakened, [`flags.${ID}.forge.kind`]: "overlay" }); }),
  bnsBlade: own(function(event, target, actor) { return W.toggleBlade(actor); }),
  bnsBite: own(function(event, target, actor) { return W.bladeBite(actor); }),
  bnsCommand: own(function(event, target, actor) { return W.commandCheck(actor, findForge(actor, "sealed")); }),
  bnsManeuver: own(function(event, target, actor) { return W.useManeuver(actor, target.dataset.id); }),
  bnsClash: own(function(event, target, actor) { return W.startClash(actor); }),
  bnsPressure: own(function(event, target, actor) { return W.exertPressure(actor); }),
  bnsBreath: own(function(event, target, actor) { return W.drawBreath(actor); }),
  bnsResolve: own(function(event, target, actor) { return W.useResolve(actor); }),
  bnsSense: own(function(event, target, actor) { return W.senseReiatsu(actor); }),
  bnsHide: own(function(event, target, actor) { return W.hideReiatsu(actor); }),
  bnsHold: own(function(event, target, actor) { return W.holdBack(actor, actor.system.attributes.tier.held + Number(target.dataset.delta)); }),
  bnsPool: own(function(event, target, actor) {
    const p = actor.system.attributes.soul.poolData;
    return p && actor.update({ "system.attributes.soul.pool": Math.clamp(p.value + Number(target.dataset.delta), 0, p.max) });
  }),
  bnsPip: own(function(event, target, actor) {
    const path = target.closest("[data-path]").dataset.path;
    const n = Number(target.dataset.n);
    const now = foundry.utils.getProperty(actor, path);
    const min = path.endsWith(".bond") ? 1 : 0;
    let value = Math.max(min, now === n ? n - 1 : n);
    if ( path.endsWith("soul.marks") && (value > now) && hasFeature(actor, "the-blade-remembers") ) W.gain(actor, "resolve", 1);
    if ( path.endsWith("soul.marks") && (value >= 3) && (actor.system.attributes.soul.bond < 5) ) {
      return actor.update({ [path]: 0, "system.attributes.soul.bond": actor.system.attributes.soul.bond + 1 });
    }
    return actor.update({ [path]: value });
  }),
  bnsStrained: own(function(event, target, actor) { return actor.update({ "system.attributes.soul.strained": !actor.system.attributes.soul.strained }); }),
  bnsArterie: own(async function(event, target, actor) {
    if ( !(await W.spend(actor, "stamina", 1)) ) return;
    return actor.setFlag(ID, "arterie", true);
  }),
  bnsSave: own(function(event, target, actor) { return actor.rollSavingThrow({ ability: target.dataset.key, event }); }),
  bnsNewBlade: own(function(event, target, actor) { return createWeapon({ actor }); }),
  bnsChoose: own(function(event, target, actor) { return chooseFor(actor.items.get(target.dataset.id)); }),
  async bnsTier(event, target) {
    if ( !game.user.isGM ) return;
    const t = this.actor.system.attributes.tier;
    const own = this.actor.system._source.attributes.tier.value;
    const auto = R.baseTier(this.actor.system.details.level ?? 0);
    const row = (value, label, sub, on) => `<label class="option"><input type="radio" name="tier" value="${value}" ${on ? "checked" : ""}><span><b>${label}</b><small>${sub}</small></span></label>`;
    const pick = await ask({
      title: `Reiatsu Tier: ${this.actor.name}`, icon: "fa-solid fa-crown",
      content: `<p class="lead">The Tier grows with the level. Here you set another one, for example Transcendent.</p><div class="bns-list">${row("auto", "By level", `Level ${this.actor.system.details.level ?? 0}: Tier ${auto}, ${R.TIER_NAMES[auto]}`, own === null)}
        ${R.TIER_NAMES.map((n, i) => row(i, `${i} · ${n}`, i === 8 ? "Beyond every level. Only the GM can give it" : "", own === i)).reverse().join("")}</div>`,
      buttons: [{ action: "ok", label: "Set Tier", icon: "fa-solid fa-check" }]
    });
    if ( pick ) return this.actor.update({ "system.attributes.tier.value": pick.tier === "auto" ? null : Number(pick.tier), ...(t.held ? { "system.attributes.tier.held": 0 } : {}) });
  },
  bnsBoss: own(function(event, target, actor) { return game.user.isGM && actor.update({ [`flags.${ID}.boss.on`]: !bossOf(actor)?.on, [`flags.${ID}.boss.used`]: false }); }),
  bnsBossAt: own(function(event, target, actor) { return game.user.isGM && actor.update({ [`flags.${ID}.boss.at`]: Math.clamp((bossOf(actor)?.at ?? 50) + Number(target.dataset.delta), 5, 95) }); }),
  bnsBossPicture: own(function(event, target, actor) { const key = target.dataset.key; return game.user.isGM && pickFile(key === "sound" ? "audio" : "image", bossOf(actor)?.[key], src => actor.update({ [`flags.${ID}.boss.${key}`]: src })); }),
  bnsBossNow: own(function(event, target, actor) { return game.user.isGM && riseBoss(actor); }),
  bnsAsleep(event, target) { this._bnsAsleep = !this._bnsAsleep; this.render({ parts: ["releases"] }); },
  bnsUnlock: own(function(event, target) {
    const item = itemOf(this, target);
    if ( !item ) return;
    if ( !game.user.isGM ) return ui.notifications.info(game.i18n.format("BNS.RankLocked", { tier: item.system.rank }));
    return item.setFlag(ID, "early", !item.getFlag(ID, "early"));
  }),
  bnsPicture: own(function(event, target, actor) { const path = target.dataset.path; return pickFile("image", foundry.utils.getProperty(actor, path), src => actor.update({ [path]: src })); }),
  bnsClear: own(function(event, target, actor) { return actor.update({ [target.dataset.path]: "" }); }),
  bnsShow(event, target) { return showPicture(target.getAttribute("src"), target.alt); },
  bnsDays: own(function(event, target, actor) { return TR.changeDays(actor, Number(target.dataset.delta)); }),
  bnsGiveDays: own(function(event, target, actor) { return TR.giveDays(actor); }),
  bnsActivity: own(function(event, target, actor) { return TR.doActivity(actor, target.dataset.id, target.dataset.goal); }),
  bnsTrainMark: own(function(event, target, actor) { return TR.setMarks(actor, Number(target.dataset.n)); }),
  bnsBoons: own(function(event, target, actor) { return TR.changeBoons(actor, Number(target.dataset.delta)); }),
  bnsSpendBoon: own(function(event, target, actor) { return TR.spendBoon(actor); }),
  bnsAddGoal: own(function(event, target, actor) { return TR.addGoal(actor); }),
  bnsGoal: own(function(event, target, actor) { return TR.changeGoal(actor, target.dataset.id, Number(target.dataset.delta)); }),
  bnsRemoveGoal: own(function(event, target, actor) { return TR.removeGoal(actor, target.dataset.id); }),
  bnsReset: own(async function(event, target, actor) {
    const a = actor.system.attributes;
    return actor.update({ "system.attributes.reiryoku.value": a.reiryoku.effectiveMax, "system.attributes.stamina.value": a.stamina.effectiveMax, "system.attributes.resolve.value": a.resolve.effectiveMax });
  })
};

function applyTechniqueFilter(sheet) {
  const { filter="all", search="" } = sheet._bnsTechnique ?? {};
  const root = sheet.element.querySelector(".bns-techniques");
  if ( !root ) return;
  const q = search.toLowerCase();
  root.querySelectorAll(".bns-chips a").forEach(a => a.classList.toggle("on", a.dataset.id === filter));
  root.querySelectorAll(".bns-tech").forEach(el => { el.hidden = ((filter !== "all") && (el.dataset.time !== filter)) || (q && !el.dataset.name.includes(q)); });
  root.querySelectorAll(".bns-group").forEach(g => { g.hidden = !g.querySelector(".bns-tech:not([hidden])"); });
}

/** Everything that has to happen after a sheet was drawn. */
export function onRenderBleach(sheet) {
  const el = sheet.element;
  el.classList.add("bns-sheet", "themed", "theme-dark");
  el.classList.remove("theme-light");
  el.dataset.race = raceOf(sheet.actor) || "none";
  const search = el.querySelector(".bns-techniques input[type=search]");
  search?.addEventListener("input", () => {
    sheet._bnsTechnique = { filter: "all", ...(sheet._bnsTechnique ?? {}), search: search.value };
    applyTechniqueFilter(sheet);
  });
  applyTechniqueFilter(sheet);
  renderOpenChoices(sheet);
}

/** Features that still wait for a decision are shown above the features and the training. */
function renderOpenChoices(sheet) {
  const el = sheet.element;
  el.querySelectorAll(".bns-open").forEach(e => e.remove());
  const open = sheet.actor.isOwner ? openChoices(sheet.actor) : [];
  if ( !open.length ) return;
  for ( const tab of ["features", "training"] ) {
    const target = el.querySelector(`.tab[data-tab="${tab}"]`);
    if ( !target ) continue;
    const box = document.createElement("div");
    box.className = "bns-open";
    box.innerHTML = "<span>Still to choose</span>";
    for ( const item of open ) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.action = "bnsChoose";
      button.dataset.id = item.id;
      button.append(item.name);
      box.append(button);
    }
    target.prepend(box);
  }
}

export { T as BLEACH_TEMPLATES };
