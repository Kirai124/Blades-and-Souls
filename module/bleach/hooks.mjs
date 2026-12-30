import { expirePressure, onHeldPressure, pressureFx, registerPressure } from "./pressure-fx.mjs";
import * as R from "./rules.mjs";
import { activeEffects, findForge, flawsOf, forgeOf, hasFeature, ID, isLost, RACES, raceOf } from "./state.mjs";
import { combatFree, crushAtOnce, endRelease, gain, markCombat, markTurn, onCardAction, setHunger, spend, turnState } from "./workflows.mjs";
import { syncWeapons } from "./forge-sync.mjs";
import { postCard } from "./chat.mjs";
import { SoulForge } from "./soul-forge.mjs";
import { limitOf, queueChoice, replaceOrigin } from "./features.mjs";
import { renderFollowUps } from "./followups.mjs";
import { createWeapon } from "./create.mjs";
import { addImportButton } from "./importer.mjs";
import { lostCatches, lostTurn, registerLost } from "./lost-form.mjs";
import { bossHolds, registerBoss } from "./boss.mjs";
import { isOwnPicture, pictureStage, playVoice, refreshArt, showPicture } from "./media.mjs";

const isLeader = () => game.users.activeGM?.isSelf ?? false;

/* -------------------------------------------- */
/*  The Reiatsu Gap                             */
/* -------------------------------------------- */

function attackerOf(message) {
  const uuid = message.getFlag?.(ID, "damage")?.actorUuid;
  return (uuid ? fromUuidSync(uuid) : null) ?? message.getAssociatedActor?.() ?? null;
}
const time = c => (c.round * Math.max(1, c.turns.length)) + c.turn;

function combinedAssault(attacker, target) {
  const c = game.combat;
  if ( !c?.started ) return 0;
  const side = a => c.combatants.find(x => x.actor === a)?.token?.disposition ?? a.prototypeToken?.disposition;
  const own = side(attacker);
  const now = time(c);
  const hits = (target.getFlag(ID, "hitBy") ?? []).filter(h => (h.combat === c.id) && (h.uuid !== attacker.uuid) && (h.side === own) && (now - h.time < c.turns.length));
  const fighters = c.combatants.filter(x => x.token?.disposition === own).length;
  return new Set(hits.map(h => h.uuid)).size >= (fighters >= 4 ? 2 : 1) ? 1 : 0;
}

/** Everything the Gap needs to know about one hit. */
export function gapFor(target, message) {
  const attacker = attackerOf(message);
  const at = attacker?.system?.attributes?.tier?.current;
  const dt = target.system.attributes?.tier?.current;
  if ( !Number.isFinite(at) || !Number.isFinite(dt) || (attacker === target) ) return null;
  const meta = message.getFlag(ID, "damage") ?? {};
  if ( meta.ignoreGap ) return { attacker, gap: 0, multiplier: 1, notes: [] };
  const opening = !!meta.opening || message.rolls?.some(r => r.isCritical);
  const notes = [];
  let attackerHelp = 0;
  let defenderHelp = 0;
  if ( at < dt ) {
    if ( opening ) notes.push("Opening");
    if ( combinedAssault(attacker, target) ) { attackerHelp++; notes.push("Combined Assault"); }
    if ( attacker.getFlag(ID, "resolveTurns") ) { attackerHelp++; notes.push("Resolve"); }
  } else if ( at > dt ) {
    if ( target.getFlag(ID, "resolveTurns") ) { defenderHelp++; notes.push("Resolve"); }
    if ( target.system.attributes.release?.stage === 3 ) { defenderHelp++; notes.push("Final Release"); }
  }
  return { attacker, at, dt, notes, ...R.gapDamage(at, dt, { opening, attackerHelp, defenderHelp }) };
}

function onPreCalculate(target, damages, options) {
  const message = options.originatingMessage;
  const meta = message?.getFlag?.(ID, "damage");
  if ( meta?.ignoreResistance ) {
    options.ignore ??= {};
    options.ignore.resistance = true;
  }
}

function onCalculate(target, damages, options) {
  const message = options.originatingMessage;
  if ( !message?.getFlag || message.system?.isHealing || (damages.amount <= 0) || (options.only === "healing") ) return;
  const meta = message.getFlag(ID, "damage") ?? {};
  const item = message.getAssociatedItem?.();
  const weapon = !!meta.weapon || (item?.type === "weapon");
  const b = target.bleach;
  const attacker = attackerOf(message);
  const pierce = weapon && attacker?.bleach?.pierce;
  const live = damages.filter(d => (d.value > 0) && !(d.type in CONFIG.DND5E.healingTypes) && !["temphp", "maximum"].includes(d.type));
  const scale = m => live.forEach(d => { d.value *= m; });
  const notes = [];

  // Ordinary weapons against real spirits
  if ( item?.getFlag?.(ID, "ordinary") && ((target.system.attributes.tier?.current ?? 0) >= 2) ) { scale(0.5); notes.push("Ordinary weapon ×½"); }

  // Hierro, armor and Living Armor reduce each hit
  if ( b ) {
    let reduce = b.reduce + (weapon ? b.armorReduction : 0);
    const hierro = (weapon || (b.hierroTechniques && meta.technique)) && !meta.ignoreHierro && !pierce ? b.hierro : 0;
    if ( hierro ) notes.push(`Hierro −${hierro}`);
    reduce += hierro;
    if ( reduce ) {
      let left = reduce;
      for ( const d of live ) { const cut = Math.min(d.value, left); d.value -= cut; left -= cut; }
      if ( reduce > hierro ) notes.push(`−${reduce - hierro}`);
    }
  }
  // Antibody: half damage from one Hollow Technique
  if ( meta.technique && hasFeature(target, "antibody") && (raceOf(attacker) === "hollow") && combatFree(target, "antibody") ) { scale(0.5); notes.push("Antibody"); options.bnsAntibody = true; }
  // Guard
  if ( target.getFlag(ID, "guard") && (weapon || meta.technique) ) { scale(pierce ? 0.75 : 0.5); notes.push("Guard"); }

  // The Gap comes last
  const gap = gapFor(target, message);
  if ( gap ) {
    scale(gap.multiplier);
    if ( gap.at !== gap.dt ) notes.push(`Gap ${gap.at} : ${gap.dt} ×${gap.multiplier}`, ...gap.notes);
  }
  damages.amount = Math.floor(damages.reduce((s, d) => ["temphp", "maximum"].includes(d.type) ? s : s + d.value, 0));
  options.bnsNotes = notes;
  if ( Array.isArray(options.bnsReport) ) options.bnsReport.push(...notes);
}

async function onApplied(target, amount, options) {
  const message = options.originatingMessage;
  if ( (amount <= 0) || !message ) return;
  if ( target.getFlag(ID, "guard") ) await target.unsetFlag(ID, "guard");
  const c = game.combat;
  const attacker = attackerOf(message);
  if ( c?.started && attacker && (attacker !== target) ) {
    const side = c.combatants.find(x => x.actor === attacker)?.token?.disposition ?? attacker.prototypeToken?.disposition;
    const old = (target.getFlag(ID, "hitBy") ?? []).filter(h => (h.combat === c.id) && (h.uuid !== attacker.uuid));
    await target.setFlag(ID, "hitBy", [...old, { uuid: attacker.uuid, combat: c.id, side, time: time(c) }]);
  }
  // Resistance against Hollow Techniques, once per combat
  if ( options.bnsAntibody && c?.started ) await markCombat(target, "antibody");
  // Feats that catch a fall
  if ( (target.system.attributes.hp.value <= 0) && !lostCatches(target) ) {
    const saves = target.items.filter(i => ["one-more-round", "brawler-refuse-to-fall", "last-spark"].includes(i.system.identifier));
    const ready = saves.filter(i => { const l = limitOf(i); return !l || (l.spent < l.max); });
    if ( ready.length ) await postCard(target, {
      title: "Not yet", chips: ready.map(i => i.name), flags: { targets: [target.uuid] },
      buttons: ready.map(i => ({ bns: "feature", icon: "fa-solid fa-heart-pulse", label: i.name, uuid: i.uuid }))
    });
  }
  // Hunger of a Hollow
  const hp = target.system.attributes.hp;
  if ( (raceOf(target) === "hollow") && c?.started && (hp.value > 0) && (hp.value < hp.max / 4) && (target.getFlag(ID, "hungerCombat") !== c.id)
    && !hasFeature(target, "hollow-evolution-6") ) {
    await target.setFlag(ID, "hungerCombat", c.id);
    await postCard(target, {
      title: "Hunger", kicker: game.i18n.localize("BNS.HungerText"), targets: [],
      buttons: [{ bns: "saves", label: `Wisdom DC ${10 + target.system.attributes.tier.current}`, ability: "wis", dc: 10 + target.system.attributes.tier.current, conditions: "berserk", half: 0 }],
      flags: { targets: [target.uuid] }
    });
  }
}

/* -------------------------------------------- */
/*  Weapon attacks                              */
/* -------------------------------------------- */

const isWeaponAttack = subject => (subject?.type === "attack") && (subject.item?.type === "weapon");

function onPreAttack(config) {
  const actor = config.subject?.actor;
  if ( !actor?.bleach || !isWeaponAttack(config.subject) ) return;
  const roll = config.rolls?.[0];
  if ( !roll ) return;
  // All In: accuracy for power. The numbers of the weapon itself are part of its attack (soulAttackBonus).
  if ( actor.getFlag(ID, "allIn") ) { roll.parts ??= []; roll.parts.push("@allIn"); roll.data = { ...(roll.data ?? {}), allIn: -(actor.system.attributes.prof ?? 0) }; }
}

function onPreDamage(config, dialog, message) {
  const activity = config.subject;
  if ( !isWeaponAttack(activity) ) return;
  const { actor, item } = activity;
  const b = actor?.bleach;
  const roll = config.rolls?.[0];
  if ( !b || !roll ) return;
  const forge = forgeOf(item);
  const melee = activity.attack?.type?.value !== "ranged";
  const base = item.system.damage.base;
  roll.parts ??= [];
  const add = (key, value) => { roll.parts.push(`@${key}`); roll.data = { ...(roll.data ?? {}), [key]: value }; };
  if ( forge?.kind !== "sealed" && b.flat ) add("soulFlat", b.flat);
  if ( forge?.kind === "sealed" ) {
    const flat = activeEffects(actor).filter(e => (e.itemId === item.id) && (e.effect.id === "charged-edge")).reduce((s, e) => s + e.count, 0) * actor.system.attributes.tier.current;
    if ( flat ) add("bladeFlat", flat);
  }
  if ( b.momentum && (activity.attack?.type?.classification === "unarmed") ) add("momentum", b.momentum);
  const extra = forge?.kind === "spirit" ? b.weaponDice + (melee ? b.meleeDice : 0) : 0;
  const berserk = actor.statuses.has("berserk") ? 1 : 0;
  if ( (extra + berserk) && base.denomination ) roll.parts.push(`${extra + berserk}d${base.denomination}`);
  if ( forge?.kind === "spirit" ) {
    const used = turnState(actor).used;
    const inCombat = !!game.combat?.started;
    for ( const o of b.once ) {
      if ( inCombat && used.includes(o.id) ) continue;
      if ( o.type ) config.rolls.push({ parts: [o.formula], data: roll.data, options: { type: o.type, types: [o.type] } });
      else roll.parts.push(o.formula);
      if ( inCombat ) config.soulOnce = [...(config.soulOnce ?? []), o.id];
    }
  }
  foundry.utils.setProperty(message, `data.flags.${ID}.damage`, { weapon: true, actorUuid: actor.uuid, itemUuid: item.uuid });
}

async function onRolledDamage(rolls, { subject }={}) {
  const actor = subject?.actor;
  if ( !actor?.isOwner || !isWeaponAttack(subject) || !game.combat?.started ) return;
  for ( const o of actor.bleach?.once ?? [] ) await markTurn(actor, o.id);
}

/* -------------------------------------------- */
/*  Combat turns                                */
/* -------------------------------------------- */

export async function startTurn(actor, combat) {
  const a = actor.system.attributes;
  if ( !a?.release ) return;
  await expirePressure(combat, actor);
  const u = {};
  const r = a.release;
  const lines = [];
  const p = "system.attributes.release.";
  const lost = isLost(actor);
  if ( combat.round > 1 && r.stage < 3 ) u[`${p}heat`] = r.heat + 1;
  if ( r.stage ) u[`${p}turns`] = r.turns + 1;
  if ( !foundry.utils.isEmpty(u) ) await actor.update(u);

  // Upkeep and duration of the Release. A boss in its last form stays there
  if ( r.stage && !bossHolds(actor) ) {
    const id = R.STAGES[r.stage];
    const turns = r.turns + 1;
    const rounds = r.rounds - 1;
    const upkeep = (r.firstTime || lost) ? 0 : R.releaseUpkeep(id, r.control[id], turns);
    if ( rounds <= 0 ) { await endRelease(actor, { reason: game.i18n.localize("BNS.TimeOver"), fallback: true }); }
    else if ( upkeep && !(await spend(actor, "stamina", upkeep, { quiet: true })) ) {
      await endRelease(actor, { reason: game.i18n.localize("BNS.NoUpkeep"), fallback: true });
    } else {
      await actor.update({ [`${p}rounds`]: rounds });
      if ( upkeep ) lines.push(`${game.i18n.localize("BNS.Upkeep")}: ${upkeep} Stamina`);
      const forge = forgeOf(findForge(actor, "spirit"));
      const hungry = R.STAGES.slice(1, r.stage + 1).some(s => flawsOf(actor, forge, s).includes("hungry"));
      if ( hungry ) { const n = 2 * a.tier.current; await actor.update({ "system.attributes.hp.value": Math.max(0, a.hp.value - n) }); lines.push(`Hungry: −${n} HP`); }
    }
  }
  const now = actor.system.attributes;
  if ( lost ) { const line = await lostTurn(actor); if ( line ) lines.push(line); }
  else if ( now.release.overlay > 0 ) {
    const left = now.release.overlay - 1;
    await actor.update({ [`${p}overlay`]: left });
    lines.push(left ? `Overlay: ${left}` : game.i18n.localize("BNS.OverlayEnds"));
  }
  if ( now.release.blade > 0 ) await actor.update({ [`${p}blade`]: now.release.blade - 1 });
  const blade = findForge(actor, "sealed");
  if ( (forgeOf(blade)?.hunger === 5) && blade.system.equipped ) {
    const n = forgeOf(blade).bladeTier ?? 1;
    await actor.update({ "system.attributes.hp.value": Math.max(0, now.hp.value - n) });
    lines.push(`${blade.name}: −${n} HP`);
  }
  // Regeneration
  const b = actor.bleach;
  if ( b.regenHP && (now.hp.value > 0) && (now.hp.value < now.hp.max) ) { await actor.applyDamage(-b.regenHP); lines.push(`+${b.regenHP} HP`); }
  if ( b.regenReiryoku ) { const got = await gain(actor, "reiryoku", b.regenReiryoku); if ( got ) lines.push(`+${got} Reiryoku`); }
  if ( hasFeature(actor, "quincy-evolution-7") ) await gain(actor, "reiryoku", now.soul.mod);
  for ( const f of ["guard", "evade", "arterie"] ) if ( actor.getFlag(ID, f) ) await actor.unsetFlag(ID, f);
  await syncWeapons(actor);
  if ( lines.length ) await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), whisper: actor.hasPlayerOwner ? [] : ChatMessage.getWhisperRecipients("GM").map(x => x.id),
    content: `<div class="bns-card slim" data-race="${raceOf(actor) || "none"}"><ul class="chips">${lines.map(l => `<li>${l}</li>`).join("")}</ul></div>`
  });
}

export async function endTurn(actor) {
  const left = actor.getFlag(ID, "resolveTurns");
  if ( left ) { if ( left > 1 ) await actor.setFlag(ID, "resolveTurns", left - 1); else await actor.unsetFlag(ID, "resolveTurns"); }
  if ( actor.statuses.has("staggered") ) {
    // Staggered ends at the end of the creature's next turn
    await actor.toggleStatusEffect("staggered", { active: false });
  }
}

/* -------------------------------------------- */
/*  The moment of a Release                     */
/* -------------------------------------------- */

async function releaseFx(fx) {
  // The voice line starts first, so the screen can stay as long as it speaks
  const wait = ms => new Promise(resolve => setTimeout(() => resolve(null), ms));
  const sound = fx.voice && game.settings.get(ID, "voiceLines") ? await Promise.race([playVoice(fx.voice), wait(2000)]) : null;
  if ( !game.settings.get(ID, "releaseFx") || document.querySelector(".bns-fx") ) return;
  const length = Number.isFinite(sound?.duration) ? Math.clamp(sound.duration + 0.6, 2.8, 20) : 2.8;
  const el = document.createElement("div");
  el.className = "bns-fx";
  el.dataset.race = fx.race;
  el.style.setProperty("--length", `${length}s`);
  el.dataset.stage = fx.stage;
  const icon = RACES[fx.race]?.icon;
  el.innerHTML = `<div class="slash"></div>${icon ? `<img src="systems/${ID}/assets/races/${icon}.webp" alt="">` : ""}<div class="words"><em></em><strong></strong></div>`;
  el.querySelector("em").textContent = fx.command ?? "";
  el.querySelector("strong").textContent = fx.name ?? "";
  document.body.append(el);
  setTimeout(() => el.remove(), length * 1000);
}

/* -------------------------------------------- */

export function registerSettings() {
  game.settings.register(ID, "releaseFx", { name: "BNS.SettingFx", hint: "BNS.SettingFxHint", scope: "client", config: true, type: Boolean, default: true });
  game.settings.register(ID, "voiceLines", { name: "BNS.SettingVoice", hint: "BNS.SettingVoiceHint", scope: "client", config: true, type: Boolean, default: true });
  game.settings.register(ID, "autoTurns", { name: "BNS.SettingTurns", hint: "BNS.SettingTurnsHint", scope: "world", config: true, type: Boolean, default: true });
  game.settings.register(ID, "heldPressure", { scope: "world", config: false, type: Object, default: {}, onChange: value => onHeldPressure(value) });
  game.settings.register(ID, "artVersion", { scope: "world", config: false, type: Number, default: 0 });
}

const ART_VERSION = 1;

export function registerHooks() {
  if ( (game.users?.activeGM?.isSelf) && (game.settings.get(ID, "artVersion") < ART_VERSION) ) {
    refreshArt().then(() => game.settings.set(ID, "artVersion", ART_VERSION))
      .catch(error => console.warn("Blades and Souls | The new pictures could not be set", error));
  }
  Hooks.on("dnd5e.getItemContextOptions", (item, options) => {
    if ( !(forgeOf(item) || (item.type === "subrace")) || !item.actor ) return;
    options.unshift({
      label: forgeOf(item)?.kind === "sealed" ? "BNS.SealedBlade" : "BNS.OpenForge", icon: "fa-solid fa-fire", visible: () => item.isOwner,
      onClick: () => SoulForge.open(item)
    });
  });
  Hooks.on("dnd5e.preCalculateDamage", onPreCalculate);
  Hooks.on("dnd5e.calculateDamage", onCalculate);
  Hooks.on("dnd5e.applyDamage", onApplied);
  Hooks.on("dnd5e.preRollAttack", onPreAttack);
  Hooks.on("dnd5e.preRollDamage", onPreDamage);
  Hooks.on("dnd5e.rollDamage", onRolledDamage);

  Hooks.on("renderChatMessageHTML", (message, html) => {
    renderFollowUps(message, html);
    html.querySelectorAll(".bns-pic").forEach(el => el.addEventListener("click", () => showPicture(el.getAttribute("src"), el.alt)));
    // A weapon with its own picture shows it large when it is sent to the chat
    const item = message.type === "item" ? message.getAssociatedItem?.() : null;
    if ( forgeOf(item) && isOwnPicture(item.img) && !html.querySelector(".bns-pic") ) {
      const img = document.createElement("img");
      Object.assign(img, { className: "bns-pic", src: item.img, alt: item.name });
      img.addEventListener("click", () => showPicture(item.img, item.name));
      html.querySelector(".card-header")?.after(img);
    }
    if ( !message.getFlag(ID, "card") ) return;
    html.querySelectorAll("[data-bns]").forEach(el => el.addEventListener("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      el.disabled = true;
      try { await onCardAction(message, el); }
      finally { el.disabled = false; }
    }));
  });
  Hooks.on("createChatMessage", message => {
    const fx = message.getFlag(ID, "releaseFx");
    if ( fx ) releaseFx(fx);
    const pressure = message.getFlag(ID, "pressureFx");
    if ( pressure ) pressureFx(pressure);
    if ( message.getFlag(ID, "pressure")?.length && isLeader() ) crushAtOnce(message);
    if ( message.getFlag(ID, "technique") && isLeader() ) collectLight(message);
  });

  // Drained follows the Reiryoku, weapons follow the state of their owner
  Hooks.on("updateActor", async (actor, changes, options) => {
    if ( !isLeader() || options.bnsSync || !actor.system.attributes?.reiryoku || isLost(actor) ) return;
    const flat = foundry.utils.flattenObject(changes);
    if ( "system.attributes.reiryoku.value" in flat ) {
      const empty = (actor.system.attributes.reiryoku.value <= 0) && (actor.system.attributes.reiryoku.effectiveMax > 0);
      if ( empty !== actor.statuses.has("drained") ) {
        await actor.toggleStatusEffect("drained", { active: empty });
        if ( empty && actor.system.attributes.release.stage ) await endRelease(actor, { reason: "Drained" });
      }
    }
  });
  // A picture chosen on the item sheet belongs to the current form
  Hooks.on("preUpdateItem", (item, changes, options) => {
    // An own text for a self-made blade is kept
    if ( !options.bnsSync && forgeOf(item)?.auto && foundry.utils.hasProperty(changes, "system.description.value")
      && (changes.system.description.value !== item.system.description.value) ) foundry.utils.setProperty(changes, `flags.${ID}.forge.auto`, false);
    if ( options.bnsSync || !changes.img || !forgeOf(item)?.images || foundry.utils.hasProperty(changes, `flags.${ID}.forge.images`) ) return;
    foundry.utils.setProperty(changes, `flags.${ID}.forge.images.${pictureStage(item)}`, changes.img);
  });
  Hooks.on("createItem", async (item, options, userId) => {
    if ( (userId !== game.user.id) || !item.actor || options.bnsImport ) return;
    if ( forgeOf(item) && (item.type === "weapon") ) await syncWeapons(item.actor);
    queueChoice(item);
    await replaceOrigin(item);
    if ( (item.type === "race") && item.actor.system.attributes?.reiryoku ) await refill(item.actor);
    if ( (item.type === "class") && item.actor.system.attributes?.reiryoku ) await refill(item.actor);
  });
  // Techniques learned ahead of time come back with a long rest
  Hooks.on("dnd5e.restCompleted", async (actor, result) => {
    if ( !(result?.longRest ?? (result?.type === "long")) || !actor.isOwner ) return;
    for ( const i of actor.items ) if ( i.getFlag(ID, "earlyUsed") ) await i.unsetFlag(ID, "earlyUsed");
  });
  registerLost();
  registerBoss();
  registerPressure();
  // Finished characters from a file
  Hooks.on("renderActorDirectory", addImportButton);
  // Own blades: a button above the list of items
  Hooks.on("renderItemDirectory", (app, element) => {
    const html = element instanceof HTMLElement ? element : element?.[0];
    const actions = html?.querySelector(".header-actions");
    if ( !actions || actions.querySelector(".bns-new-blade") || !Item.implementation.canUserCreate(game.user) ) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bns-new-blade";
    button.innerHTML = '<i class="fa-solid fa-khanda" inert></i> <span>New blade</span>';
    button.addEventListener("click", () => createWeapon());
    actions.append(button);
  });
  // The lists were drawn before these buttons existed
  for ( const list of [ui.actors, ui.items] ) if ( list?.rendered ) list.render();
  Hooks.on("combatStart", async combat => {
    if ( !isLeader() ) return;
    for ( const c of combat.combatants ) if ( c.actor?.system.attributes?.release ) await c.actor.update({ "system.attributes.release.heat": 0 });
  });
  Hooks.on("deleteCombat", async combat => {
    if ( !isLeader() ) return;
    for ( const c of combat.combatants ) {
      const actor = c.actor;
      if ( !actor?.system.attributes?.release ) continue;
      const flags = Object.fromEntries(["turn", "combatUsed", "allIn", "guard", "evade", "arterie", "hitBy", "resolveTurns", "steadyBreath"].filter(f => actor.getFlag(ID, f) !== undefined).map(f => [`flags.${ID}.${f}`, _del]));
      const pool = actor.system.attributes.soul.poolData;
      await actor.update({ "system.attributes.release.heat": 0, "system.attributes.release.firstTime": false, ...(pool && !pool.refills ? { "system.attributes.soul.pool": 0 } : {}), ...flags });
    }
  });
}

/** Collector of Light: a Technique cast nearby gives Reiryoku back, once per round. */
async function collectLight(message) {
  const caster = canvas?.tokens?.get(message.speaker?.token);
  const rank = message.getFlag(ID, "rank") ?? 0;
  if ( !caster || !rank ) return;
  const round = game.combat?.started ? `${game.combat.id}.${game.combat.round}` : "";
  for ( const t of canvas.tokens.placeables ) {
    if ( !t.actor || (t === caster) || !hasFeature(t.actor, "collector-of-light") || (round && (t.actor.getFlag(ID, "lightRound") === round)) ) continue;
    if ( canvas.grid.measurePath([caster.center, t.center]).distance > 60 ) continue;
    if ( round ) await t.actor.setFlag(ID, "lightRound", round);
    const got = await gain(t.actor, "reiryoku", rank);
    if ( got ) await postCard(t.actor, { title: "Collector of Light", chips: [`+${got} Reiryoku`] });
  }
}

/** Fresh characters start with full resources. */
async function refill(actor) {
  const a = actor.system.attributes;
  const u = {};
  for ( const k of ["reiryoku", "stamina", "resolve"] ) if ( !a[k].value && a[k].effectiveMax ) u[`system.attributes.${k}.value`] = a[k].effectiveMax;
  const bond = R.startingBond(a.tier.base);
  if ( a.soul.bond < bond ) u["system.attributes.soul.bond"] = bond;
  if ( !foundry.utils.isEmpty(u) ) await actor.update(u);
}

export async function onTurnChange(combat, changed) {
  if ( !isLeader() || !game.settings.get(ID, "autoTurns") || !("turn" in changed || "round" in changed) ) return;
  const forward = !("round" in changed) || (changed.round >= (combat.previous?.round ?? 0));
  if ( !forward || !combat.started ) return;
  const previous = combat.combatants.get(combat.previous?.combatantId)?.actor;
  if ( previous?.system.attributes?.release ) await endTurn(previous);
  const actor = combat.combatant?.actor;
  if ( actor?.system.attributes?.release ) await startTurn(actor, combat);
}

export { setHunger };
