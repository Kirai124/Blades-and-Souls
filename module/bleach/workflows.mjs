import { endPressure, heldPressure, holdPressure, pressureScene } from "./pressure-fx.mjs";
import * as R from "./rules.mjs";
import {
  activeEffects, aspectOf, BOND_NAMES, choiceFor, CONTROL_NAMES, DATA, findForge, flawsOf, forgeOf, hasFeature, ID, LOYALTY_NAMES, pointsFor, priceFor, RACES,
  isLost, raceOf, sleepingSoul
} from "./state.mjs";
import { useOf } from "./effects.mjs";
import { ask, d20, damagesOf, diceText, esc, natural, postCard, postDamage, sign, targetUuids, warn } from "./chat.mjs";
import { syncWeapons } from "./forge-sync.mjs";
import { currentPicture, isOwnPicture } from "./media.mjs";
import { callName, endLost } from "./lost-form.mjs";

const A = actor => actor.system.attributes;

/* -------------------------------------------- */
/*  Resources                                   */
/* -------------------------------------------- */

export function available(actor, key) {
  const r = A(actor)[key];
  return Math.max(0, r?.value ?? 0) + Math.max(0, r?.temp ?? 0);
}

/** Pay with temporary points first. With Blood Price, missing Reiryoku is paid with Hit Points. */
export async function spend(actor, key, amount, { quiet=false }={}) {
  amount = Math.max(0, Math.floor(Number(amount) || 0));
  if ( !amount ) return true;
  const r = A(actor)[key];
  if ( !r || (isLost(actor) && ["reiryoku", "stamina"].includes(key)) ) return true;
  const have = available(actor, key);
  if ( have < amount ) {
    const missing = amount - have;
    const blood = (key === "reiryoku") && activeEffects(actor).some(e => e.effect.id === "blood-price");
    if ( blood && (A(actor).hp.value > missing * 2) ) {
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Blood Price" }, content: `<p>${game.i18n.format("BNS.BloodPrice", { reiryoku: missing, hp: missing * 2 })}</p>`, rejectClose: false
      });
      if ( !ok ) return false;
      await actor.update({
        [`system.attributes.${key}.value`]: 0, [`system.attributes.${key}.temp`]: 0, "system.attributes.hp.value": A(actor).hp.value - (missing * 2)
      });
      return true;
    }
    if ( !quiet ) warn(game.i18n.format("BNS.NotEnough", { name: actor.name, resource: game.i18n.localize(`BNS.${key.capitalize()}`), need: amount, have }));
    return false;
  }
  const temp = Math.min(r.temp ?? 0, amount);
  await actor.update({ [`system.attributes.${key}.temp`]: (r.temp ?? 0) - temp, [`system.attributes.${key}.value`]: r.value - (amount - temp) });
  return true;
}

export async function gain(actor, key, amount) {
  const r = A(actor)[key];
  amount = Math.floor(Number(amount) || 0);
  if ( !r || (amount <= 0) ) return 0;
  if ( (key === "reiryoku") && actor.statuses.has("soulWounded") ) { warn(game.i18n.localize("BNS.SoulWoundedBlocks")); return 0; }
  const value = Math.min(r.effectiveMax ?? r.max ?? Infinity, r.value + amount);
  const got = value - r.value;
  if ( got > 0 ) await actor.update({ [`system.attributes.${key}.value`]: value });
  return Math.max(0, got);
}

/* -------------------------------------------- */
/*  Turn bookkeeping                            */
/* -------------------------------------------- */

export function turnStamp() {
  const c = game.combat;
  return c?.started ? `${c.id}.${c.round}.${c.turn}` : null;
}
export function turnState(actor) {
  const stamp = turnStamp();
  const state = actor.getFlag(ID, "turn");
  return stamp && (state?.stamp === stamp) ? state : { stamp, used: [] };
}
export async function markTurn(actor, key) {
  const state = turnState(actor);
  if ( !state.stamp || state.used.includes(key) ) return;
  await actor.setFlag(ID, "turn", { stamp: state.stamp, used: [...state.used, key] });
}
/** Things that are free or possible once per combat. */
export function combatFree(actor, key) {
  if ( !game.combat?.started ) return false;
  const state = actor.getFlag(ID, "combatUsed");
  return !((state?.combat === game.combat.id) && state.used?.includes(key));
}
export async function markCombat(actor, key) {
  if ( !game.combat?.started ) return;
  const state = actor.getFlag(ID, "combatUsed");
  const used = state?.combat === game.combat.id ? state.used ?? [] : [];
  await actor.setFlag(ID, "combatUsed", { combat: game.combat.id, used: [...used, key] });
}
export async function oncePerTurn(actor, key, label) {
  if ( !turnState(actor).used.includes(key) ) return true;
  return foundry.applications.api.DialogV2.confirm({
    window: { title: label }, content: `<p>${game.i18n.format("BNS.AlreadyThisTurn", { name: esc(label) })}</p>`, rejectClose: false
  });
}

/* -------------------------------------------- */
/*  Techniques                                  */
/* -------------------------------------------- */

export function techniqueStats(actor, item) {
  const s = item.system;
  const mod = id => actor.system.abilities[id]?.mod ?? 0;
  const spirit = A(actor).soul?.mod ?? 0;
  const oneLanguage = hasFeature(actor, "blade-master-path-of-the-spell-sword-one-language");
  let m = spirit;
  if ( s.ability === "strdex" ) m = Math.max(mod("str"), mod("dex"));
  else if ( s.ability === "dex" ) m = mod("dex");
  else if ( s.ability === "dexspirit" ) m = Math.max(mod("dex"), spirit);
  else if ( oneLanguage ) m = Math.max(spirit, mod("str"), mod("dex"));
  const stars = s.stars.filter(x => x === "accuracy").length;
  const prof = A(actor).prof ?? 0;
  const extra = actor.bleach?.dc ?? 0;
  const special = choiceFor(actor, "specialist")?.list === s.list ? ((A(actor).tier?.base ?? 1) >= 5 ? 2 : 1) : 0;
  return { mod: m, attack: prof + m + stars + special, dc: 8 + prof + m + stars + extra + special };
}

export function maxRank(actor, item) {
  return Math.max(item?.system.rank ?? 1, R.highestRank(A(actor).tier?.base ?? 1));
}

/** Is the Rank of this Technique still too high? The GM can allow a single one (Boon: Ahead of Time). */
export function isLocked(actor, item) {
  return (item.system.rank > R.highestRank(A(actor).tier?.base ?? 1)) && !item.getFlag(ID, "early");
}
/** Picture of the weapon for the chat, if somebody has chosen one. */
function pictureOf(item) {
  const src = item ? currentPicture(item) : "";
  return isOwnPicture(src) ? src : "";
}

const isKido = item => ["hado", "bakudo", "healing"].includes(item.system.list);

/** Range of a Technique. Long Shot makes it half as long again. */
export function techniqueRange(actor, item) {
  const text = item.system.range;
  if ( item.system.identifier === "cero" ) { const shape = choiceFor(actor, "color-of-the-cero")?.shape; if ( shape ) return shape; }
  return actor.bleach?.rangeHalf ? text.replace(/\d+/, n => Number(n) > 5 ? String(Math.floor(Number(n) * 1.5)) : n) : text;
}

/** Cast a Technique: choose the Rank, pay, roll and post everything. */
export async function useTechnique(item, config={}) {
  const actor = item.actor;
  const s = item.system;
  if ( actor.statuses.has("drained") ) return warn(game.i18n.localize("BNS.DrainedBlocks"));
  if ( isLocked(actor, item) && !game.user.isGM ) return warn(game.i18n.format("BNS.RankTooHigh", { name: item.name, rank: s.rank }));
  if ( (item.getFlag(ID, "early") === "once") && (s.rank > R.highestRank(A(actor).tier?.base ?? 1)) && item.getFlag(ID, "earlyUsed") && !game.user.isGM ) return warn(`${item.name}: once per long rest until your Tier is high enough.`);
  const stats = techniqueStats(actor, item);
  const range = techniqueRange(actor, item);
  const charging = actor.getFlag(ID, "charging");
  const releasing = charging?.itemId === item.id;
  const race = raceOf(actor);
  const kido = isKido(item) && !!(s.damage);
  const soulReaper = (race === "soul-reaper") || (sleepingSoul(actor)?.system.awakened && (sleepingSoul(actor).system.parentRace === "soul-reaper"));
  const silent = soulReaper && hasFeature(actor, "soul-reaper-evolution-5");
  const top = maxRank(actor, item);
  const price = r => R.techniqueCost(r, { stars: s.stars, override: r === s.rank ? s.cost : null });
  const formula = s.damage || s.healing;
  const scales = !!R.parseDice(formula) || !!s.reduce;
  const freeCero = (s.identifier === "cero") && (A(actor).release.blade > 0) && forgeOf(findForge(actor, "sealed"))?.evolutions?.includes("its-own-cero");
  const bonusStar = s.stars.includes("bonus");
  const chargedStar = s.stars.includes("charged");

  const cheapCero = (s.identifier === "cero") && hasFeature(actor, "color-of-the-cero") && combatFree(actor, "cero");
  let use = config.quick;
  // Out of the chat, a Technique without a real choice is cast at once
  if ( !use && config.follow && !(scales && (top > s.rank)) && !chargedStar && !bonusStar ) use = { action: "cast", rank: s.rank, extra: actor.bleach?.techniqueDie ?? 0, discount: 0 };
  if ( !use ) {
    const ranks = Array.fromRange(top - s.rank + 1, s.rank).map(r => {
      const f = scales ? R.techniqueFormula(formula || s.reduce, { rank: s.rank, castRank: r, activation: s.activation, scaling: s.scaling, stars: s.stars }) : "";
      return `<label class="rank"><input type="radio" name="rank" value="${r}" ${r === (charging && releasing ? charging.rank : s.rank) ? "checked" : ""} ${releasing ? "disabled" : ""}>
        <b>${r}</b><span>${f || "—"}</span><em>${price(r)} R</em></label>`;
    }).join("");
    use = await ask({
      title: item.name, icon: "fa-solid fa-burst",
      content: `
        <p class="lead">${esc(CONFIG.DND5E.techniqueLists[s.list]?.label ?? s.list)} · ${esc(s.time)} · ${esc(range)}${s.attack ? ` · ${game.i18n.localize("BNS.Attack")} ${sign(stats.attack)}` : ""}${s.save ? ` · DC ${stats.dc}` : ""}</p>
        ${scales && (top > s.rank) ? `<div class="ranks">${ranks}</div>` : `<input type="hidden" name="rank" value="${s.rank}">`}
        <div class="checks">
          ${kido && soulReaper ? `<label><input type="checkbox" name="spoken" ${silent ? "checked" : ""}> ${game.i18n.localize("BNS.SpokenKido")}</label>` : ""}
          ${chargedStar ? `<label><input type="checkbox" name="chargedStar"> ${game.i18n.localize("BNS.StarChargedUse")}</label>` : ""}
          ${bonusStar ? `<label><input type="checkbox" name="bonusStar"> ${game.i18n.localize("BNS.StarBonusUse")}</label>` : ""}
          ${s.attack ? `<label>${game.i18n.localize("BNS.Roll")} <select name="mode"><option value="0">${game.i18n.localize("BNS.Normal")}</option><option value="1">${game.i18n.localize("BNS.Advantage")}</option><option value="-1">${game.i18n.localize("BNS.Disadvantage")}</option></select></label>` : ""}
          <label>${game.i18n.localize("BNS.ExtraDice")} <input type="number" name="extra" value="${actor.bleach?.techniqueDie ?? 0}" min="0" max="20"></label>
          <label>${game.i18n.localize("BNS.CostChange")} <input type="number" name="discount" value="${freeCero ? -price(s.rank) : cheapCero ? -Math.floor(price(s.rank) / 2) : 0}"></label>
        </div>
        ${s.stars.includes("unique") && s.unique ? `<p class="hint"><b>★</b> ${esc(s.unique)}</p>` : ""}`,
      buttons: [
        { action: "cast", label: game.i18n.localize(releasing ? "BNS.ReleaseCharge" : "BNS.Cast"), icon: "fa-solid fa-burst" },
        ...(s.chargeable && !releasing ? [{ action: "charge", label: game.i18n.localize("BNS.Charge"), icon: "fa-solid fa-battery-half" }] : []),
        ...(releasing ? [{ action: "drop", label: game.i18n.localize("BNS.DropCharge"), icon: "fa-solid fa-xmark" }] : [])
      ]
    });
  }
  if ( !use ) return;
  const rank = releasing ? charging.rank : Math.clamp(Number(use.rank) || s.rank, s.rank, top);

  if ( use.action === "drop" ) return endCharge(actor);
  if ( (s.activation === "hit") && !(await oncePerTurn(actor, "hit", game.i18n.localize("BNS.PartOfHit"))) ) return;

  if ( !releasing ) {
    const cost = Math.max(0, price(rank) + (Number(use.discount) || 0));
    if ( !(await spend(actor, "reiryoku", cost)) ) return;
    use.paid = cost;
    if ( cheapCero ) await markCombat(actor, "cero");
    if ( (item.getFlag(ID, "early") === "once") && (s.rank > R.highestRank(A(actor).tier?.base ?? 1)) ) await item.setFlag(ID, "earlyUsed", true);
  }
  if ( use.action === "charge" ) {
    await actor.setFlag(ID, "charging", { itemId: item.id, rank });
    await concentrate(actor, true);
    return postCard(actor, {
      title: item.name, item, kicker: game.i18n.localize("BNS.ChargingNow"), chips: [`${game.i18n.localize("BNS.Rank")} ${rank}`, `${use.paid} Reiryoku`],
      body: `<p>${game.i18n.localize("BNS.ChargingText")}</p>`
    });
  }
  if ( releasing ) await endCharge(actor);
  if ( s.activation === "hit" ) await markTurn(actor, "hit");

  const charged = releasing || !!use.chargedStar;
  const options = {
    rank: s.rank, castRank: rank, activation: s.activation, scaling: s.scaling, stars: s.stars, charged,
    spoken: !!use.spoken && kido, extra: Number(use.extra) || 0
  };
  const data = { spirit: A(actor).soul.mod };
  const chips = [
    `${game.i18n.localize("BNS.Rank")} ${rank}`, s.time, range, s.duration !== "Instant" ? s.duration : "",
    use.paid !== undefined ? `${use.paid} Reiryoku` : "", charged ? game.i18n.localize("BNS.Charged") : "", options.spoken ? game.i18n.localize("BNS.SpokenKido") : "",
    s.stars.includes("range") ? game.i18n.localize("BNS.StarRangeChip") : ""
  ];
  const buttons = [];
  const onHitSave = s.save && s.conditions.length;
  if ( s.save ) buttons.push({
    bns: "saves", label: `${CONFIG.DND5E.abilities[s.save]?.label ?? s.save} DC ${stats.dc}`, ability: s.save, dc: stats.dc,
    conditions: s.conditions.join(","), half: s.half ? 1 : 0
  });
  else if ( s.conditions.length ) buttons.push({
    bns: "conditions", icon: "fa-solid fa-link", conditions: s.conditions.join(","),
    label: s.conditions.map(c => conditionLabel(c)).join(", ")
  });
  if ( ["action", "bonus", "reaction"].includes(s.activation) && s.damage ) buttons.push({
    bns: "clash", icon: "fa-solid fa-khanda", label: game.i18n.localize("BNS.Clash"), rank, uuid: item.uuid, charged: charged ? 1 : 0
  });
  const card = await postCard(actor, {
    title: item.name, item, kicker: CONFIG.DND5E.techniqueLists[s.list]?.label ?? "", chips,
    body: `${s.description.value ?? ""}${s.note ? `<p><em>${esc(s.note)}</em></p>` : ""}${s.unique ? `<p><b>★</b> ${esc(s.unique)}</p>` : ""}`,
    buttons, flags: { rank, technique: true }, open: false
  });

  const meta = {
    technique: true, rank, itemUuid: item.uuid, ignoreHierro: s.ignoreHierro,
    ignoreResistance: s.ignoreResistance || s.stars.includes("pierce")
  };
  const will = s.damage && hasFeature(actor, "spirit-caster-power-of-will") ? " + @spirit" : "";
  const damageType = (s.identifier === "cero" && choiceFor(actor, "color-of-the-cero")?.type) || s.damageType || "force";
  const damages = [];
  const count = s.attack ? s.attacks : s.rolls;
  for ( let i = 0; i < count; i++ ) {
    const n = count > 1 ? ` ${i + 1}/${count}` : "";
    let critical = !!config.critical && (s.activation === "hit");
    if ( s.attack ) {
      const roll = await d20(stats.attack, { mode: Number(use.mode) || 0, actor, flavor: `${item.name}: ${game.i18n.localize("BNS.SpiritAttack")}${n}` });
      if ( natural(roll) === 1 ) continue;
      critical = natural(roll) === 20;
    }
    if ( s.damage ) damages.push(await postDamage(actor, R.techniqueFormula(s.damage, options) + (i ? "" : will), damageType, `${item.name}${n}`, { critical, meta, data }));
  }
  if ( s.healing ) {
    const heal = actor.bleach?.healing ? ` + ${actor.bleach.healing}` : "";
    const steady = hasFeature(actor, "medic-steady-soul") ? " + @spirit" : "";
    damages.push(await postDamage(actor, R.techniqueFormula(s.healing, options) + heal + steady, "healing", item.name, { heal: true, meta, data }));
  }
  if ( s.reduce ) {
    const roll = await (new Roll(R.techniqueFormula(s.reduce, options))).evaluate();
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `${item.name}: ${game.i18n.localize("BNS.Reduction")}` });
  }
  const ids = damages.filter(Boolean).map(m => m.id);
  if ( card && ids.length ) await card.setFlag(ID, "damageIds", ids);
  if ( s.concentration ) await concentrate(actor, true, item);
  return card;
}

export async function endCharge(actor) {
  await actor.unsetFlag(ID, "charging");
  await concentrate(actor, false);
}
async function concentrate(actor, active) {
  const id = CONFIG.specialStatusEffects?.CONCENTRATING;
  if ( id && (actor.statuses.has(id) !== active) ) await actor.toggleStatusEffect(id, { active });
}
export function conditionLabel(id) {
  const c = CONFIG.DND5E.conditionTypes[id] ?? CONFIG.statusEffects.find(e => e.id === id);
  return game.i18n.localize(c?.name ?? c?.label ?? id);
}

/** Choose or remove the star with the given number. */
export async function editStar(item, index) {
  const stars = [...item.system.stars];
  if ( index < stars.length ) {
    const known = stars[index];
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: item.name }, rejectClose: false,
      content: `<p>${game.i18n.format("BNS.RemoveStar", { star: index + 1, name: game.i18n.localize(`BNS.Star.${known}`) })}</p>`
    });
    if ( ok ) await item.update({ "system.stars": stars.slice(0, index) });
    return;
  }
  const n = stars.length + 1;
  const pool = n === 1 ? ["accuracy", "range", "cost"] : n === 2 ? ["accuracy", "range", "cost", "die", "pierce"] : ["bonus", "charged", "unique"];
  const content = pool.map((o, i) => `<label class="option"><input type="radio" name="star" value="${o}" ${i ? "" : "checked"}><span><b>${game.i18n.localize(`BNS.Star.${o}`)}</b>
    ${game.i18n.localize(`BNS.StarText.${o}`)}</span></label>`).join("")
    + (n === 3 ? `<label class="wide">${game.i18n.localize("BNS.UniqueChange")}<textarea name="unique" rows="2">${esc(item.system.unique)}</textarea></label>` : "");
  const pick = await ask({
    title: `${item.name}: ${"★".repeat(n)}`, icon: "fa-solid fa-star", content,
    buttons: [{ action: "ok", label: game.i18n.localize("BNS.TakeStar"), icon: "fa-solid fa-star" }]
  });
  if ( !pick?.star ) return;
  const update = { "system.stars": [...stars, pick.star] };
  if ( pick.star === "unique" ) update["system.unique"] = pick.unique ?? "";
  await item.update(update);
}

/* -------------------------------------------- */
/*  Effects of a Spirit Weapon                  */
/* -------------------------------------------- */

export async function useEffect(actor, effectId, itemId, { critical: crit=false }={}) {
  const entry = activeEffects(actor).find(e => (e.effect.id === effectId) && (!itemId || (e.itemId === itemId)));
  const effect = entry?.effect ?? DATA.effects.get(effectId);
  if ( !effect ) return;
  const item = actor.items.get(itemId ?? entry?.itemId);
  if ( !entry ) return postCard(actor, { title: effect.name, item, kicker: game.i18n.localize("BNS.EffectSleeping"), body: effect.text });
  const u = useOf(effectId);
  const a = A(actor);
  const tier = a.tier.current;
  const b = actor.bleach;
  if ( u.clash ) return startClash(actor);
  let cost = Math.ceil(R.signatureCost(tier) * (u.cost ?? 0));
  const release = a.release;
  if ( u.cost ) {
    if ( !(await oncePerTurn(actor, "signature", game.i18n.localize("BNS.SignatureCost"))) ) return;
    const freeKey = `free-${release.stage}`;
    const race = raceOf(actor);
    const flags = actor.getFlag(ID, "signatureUsed") ?? [];
    let reason = "";
    if ( release.firstTime && !flags.includes(effectId) ) { cost = 0; reason = game.i18n.localize("BNS.FirstTime"); }
    else if ( (race === "soul-reaper") && (release.stage === 2) && !flags.includes(freeKey) ) { cost = 0; reason = "The Final Word"; }
    else if ( (race === "soul-reaper") && (release.stage === 1) && !flags.includes(freeKey) ) { cost = Math.floor(cost / 2); reason = "Called by Name"; }
    if ( !(await spend(actor, "reiryoku", cost)) ) return;
    await actor.setFlag(ID, "signatureUsed", [...new Set([...flags, effectId, freeKey])]);
    await markTurn(actor, "signature");
    entry.reason = reason;
  }
  const dc = a.soul.dc;
  const signature = share => {
    const n = R.signatureDice(tier, b.signatureExtra);
    return share === "max" ? String(n * b.signatureFaces) : `${Math.max(1, Math.floor(n * share))}d${b.signatureFaces}`;
  };
  let formula = u.sig ? signature(u.sig) : u.dice ? u.dice(tier) : u.flat ? String(u.flat(tier)) : "";
  if ( u.weaponDie && item?.system.damage?.base?.denomination ) formula = `1d${item.system.damage.base.denomination} + ${formula}`;
  if ( u.spirit ) formula += ` + ${a.soul.mod}`;
  const buttons = [];
  if ( u.save ) buttons.push({
    bns: "saves", label: `${CONFIG.DND5E.abilities[u.save].label} DC ${dc}`, ability: u.save, dc, half: u.half ? 1 : 0,
    conditions: (u.conditions ?? []).join(","), seal: u.sealRelease ? 1 : 0
  });
  if ( u.drain ) buttons.push({ bns: "drain", icon: "fa-solid fa-droplet", label: `${u.drain(tier)} Reiryoku`, amount: u.drain(tier) });
  const card = await postCard(actor, {
    title: effect.name, item, kicker: `${entry.source} · ${effect.size.capitalize()}`, body: effect.text, buttons, open: !formula,
    chips: [u.cost ? `${cost} Reiryoku` : "", entry.reason, u.area, u.hit ? game.i18n.localize("BNS.OnHit") : "", formula], flags: { rank: Math.min(6, tier), effect: effectId }
  });
  if ( !formula ) return card;
  let message;
  const meta = { effect: effectId, rank: Math.min(6, tier), ignoreGap: !!u.ignoreGap };
  if ( u.kind === "reduce" ) {
    const roll = await (new Roll(formula)).evaluate();
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `${effect.name}: ${game.i18n.localize("BNS.Reduction")}` });
  }
  else if ( u.kind === "heal" ) message = await postDamage(actor, formula + (b.healing ? ` + ${b.healing}` : ""), "healing", effect.name, { heal: true, meta });
  else {
    const critical = !!u.hit && (crit || game.keyboard?.isModifierActive?.("Alt"));
    message = await postDamage(actor, formula, entry.type, effect.name, { meta, critical });
  }
  if ( card && message ) await card.setFlag(ID, "damageIds", [message.id]);
  return card;
}

/* -------------------------------------------- */
/*  Releases                                    */
/* -------------------------------------------- */

export function releaseInfo(actor, stage) {
  const a = A(actor);
  const weapon = findForge(actor, "spirit");
  const forge = forgeOf(weapon) ?? {};
  const race = raceOf(actor) || "soul-reaper";
  const id = R.STAGES[stage];
  const need = R.STAGE_NEEDS[id];
  const late = forge.special === "late-riser" ? 1 : 0;
  const problems = [];
  if ( a.tier.base < need.tier + (stage === 1 ? late : 0) ) problems.push(`Tier ${need.tier + (stage === 1 ? late : 0)}`);
  if ( a.soul.bond < need.bond ) problems.push(`${RACES[race].bond} ${need.bond}`);
  if ( (stage === 2) && (a.release.usedSecond >= (hasFeature(actor, "again") ? 2 : 1)) ) problems.push(game.i18n.localize("BNS.UsedShort"));
  if ( (stage === 3) && a.release.usedFinal ) problems.push(game.i18n.localize("BNS.UsedLong"));
  if ( a.release.blade > 0 && !forgeOf(findForge(actor, "sealed"))?.evolutions?.includes("shared-body") ) problems.push(game.i18n.localize("BNS.BladeUnsealed"));
  const control = a.release.control[id];
  const heat = a.release.heat * (hasFeature(actor, "slow-fire") ? 2 : 1);
  const free = (stage === 1) && ((race === "fullbringer") || (forge.nature === "the-sleepless"));
  let extra = a.soul.strained ? 1 : 0;
  if ( (stage === 2) && a.release.usedSecond ) extra += 2;
  return {
    stage, id, race, control, free, problems, label: RACES[race].releases[id], name: forge.names?.[id] || "",
    command: stage === 1 ? (forge.command ?? "") : "", cost: R.releaseCost(id, { heat, free, extra }),
    upkeep: R.releaseUpkeep(id, control, 3), rounds: R.releaseRounds(id, control, { hourglass: flawsOf(actor, forge, id).includes("hourglass") }),
    done: a.release.done[id], active: a.release.stage === stage, contained: a.release.stage > stage,
    points: pointsFor(actor, forge, id), spent: priceFor(forge, id), controlLabel: CONTROL_NAMES[control]
  };
}

export async function activateRelease(actor, stage, { quick=false }={}) {
  const a = A(actor);
  if ( a.release.stage === stage ) return endRelease(actor);
  if ( actor.statuses.has("drained") ) return warn(game.i18n.localize("BNS.DrainedBlocks"));
  const info = releaseInfo(actor, stage);
  const weapon = findForge(actor, "spirit");
  if ( !weapon ) return warn(game.i18n.localize("BNS.NoSpiritWeapon"));
  const forge = forgeOf(weapon);
  const firstPossible = !info.done;
  const pick = quick ? { cost: 0 } : await ask({
    title: `${info.label}${info.name ? `: ${info.name}` : ""}`, icon: "fa-solid fa-fire",
    content: `
      ${info.problems.length ? `<p class="problem"><i class="fa-solid fa-triangle-exclamation"></i> ${info.problems.map(esc).join(" · ")}. ${game.i18n.localize("BNS.ReleaseAnyway")}</p>` : ""}
      ${info.command ? `<p class="command">“${esc(info.command)}”</p>` : ""}
      <ul class="facts"><li><b>${info.cost}</b> Stamina</li><li><b>${info.upkeep}</b> ${game.i18n.localize("BNS.Upkeep")}</li>
      <li><b>${info.stage === 1 ? "10 min" : info.rounds}</b> ${info.stage === 1 ? "" : game.i18n.localize("BNS.Rounds")}</li><li><b>${esc(info.controlLabel)}</b></li></ul>
      <div class="checks">
        ${firstPossible ? `<label><input type="checkbox" name="first"> ${game.i18n.localize("BNS.FirstTimeAsk")}</label>` : ""}
        <label><input type="checkbox" name="early"> ${game.i18n.localize("BNS.TooEarlyAsk")}</label>
        <label>${game.i18n.localize("BNS.Stamina")} <input type="number" name="cost" min="0" value="${info.cost}"></label>
      </div>`,
    buttons: [{ action: "go", label: game.i18n.localize("BNS.ReleaseNow"), icon: "fa-solid fa-fire" }]
  });
  if ( !pick ) return;
  const cost = (pick.first || pick.early) ? 0 : Math.max(0, pick.cost);
  if ( pick.early && !(await spend(actor, "resolve", 1)) ) return;
  if ( !(await spend(actor, "stamina", cost)) ) return;

  const race = info.race;
  const base = a.tier.base;
  const tier = stage >= 2 ? Math.min(8, base + 1) : a.tier.current;
  const rel = "system.attributes.release.";
  const update = {
    [`${rel}stage`]: stage, [`${rel}turns`]: 0, [`${rel}rounds`]: pick.early ? 3 : info.rounds, [`${rel}firstTime`]: !!pick.first
  };
  if ( pick.first ) update[`${rel}done.${info.id}`] = true;
  if ( stage === 2 ) update[`${rel}usedSecond`] = a.release.usedSecond + 1;
  if ( stage === 3 ) update[`${rel}usedFinal`] = a.release.usedFinal + 1;
  await actor.update(update);
  await actor.unsetFlag(ID, "signatureUsed");
  await syncWeapons(actor);

  // One-time gains
  const b = actor.bleach;
  const lines = [];
  const u = {};
  let temp = b.tempOnRelease;
  let heal = 0;
  if ( (race === "hollow") && (stage === 1) ) temp += 3 * tier;
  if ( (race === "hollow") && (stage >= 2) ) heal += 5 * tier;
  if ( pick.first ) { heal += Math.floor(a.hp.max / 2); await gain(actor, "reiryoku", Math.floor(a.reiryoku.effectiveMax / 2)); lines.push(game.i18n.localize("BNS.FirstTimeText")); }
  if ( temp > (a.hp.temp ?? 0) ) { u["system.attributes.hp.temp"] = temp; lines.push(`${temp} ${game.i18n.localize("BNS.TempHP")}`); }
  if ( heal ) { u["system.attributes.hp.value"] = Math.min(a.hp.effectiveMax ?? a.hp.max, a.hp.value + heal); lines.push(`+${heal} HP`); }
  if ( !foundry.utils.isEmpty(u) ) await actor.update(u);
  if ( b.staminaOnRelease && !actor.getFlag(ID, "steadyBreath") ) {
    await gain(actor, "stamina", b.staminaOnRelease);
    await actor.setFlag(ID, "steadyBreath", true);
    lines.push(`+${b.staminaOnRelease} Stamina`);
  }
  if ( (race === "fullbringer") && (stage === 2) && (a.resolve.value < a.resolve.effectiveMax) ) { await gain(actor, "resolve", 1); lines.push("One More Time: +1 Resolve"); }
  if ( pick.early ) lines.push(game.i18n.localize("BNS.TooEarlyText"));

  const ids = R.STAGES.slice(1, stage + 1).flatMap(k => forge.effects?.[k] ?? []);
  const names = ids.map(id => DATA.effects.get(id)?.name).filter(Boolean);
  return postCard(actor, {
    title: info.name || info.label, kicker: info.command ? `“${info.command}”` : info.label, big: true,
    icon: `systems/${ID}/assets/races/${RACES[race].icon}.webp`,
    chips: [info.label, `Tier ${tier} · ${R.TIER_NAMES[tier]}`, cost ? `${cost} Stamina` : "", ...lines],
    picture: pictureOf(weapon),
    body: `${forge.looks?.[info.id] ? `<p>${esc(forge.looks[info.id])}</p>` : ""}${names.length ? `<p>${names.map(esc).join(" · ")}</p>` : ""}`,
    flags: { releaseFx: { name: info.name || info.label, command: info.command, race, stage, voice: forge.voices?.[info.id] || "" } }
  });
}

export async function endRelease(actor, { reason="", fallback=false }={}) {
  const a = A(actor);
  const stage = a.release.stage;
  if ( !stage ) return;
  const forge = forgeOf(findForge(actor, "spirit")) ?? {};
  const id = R.STAGES[stage];
  const to = fallback && (stage > 1) ? 1 : 0;
  await actor.update({
    "system.attributes.release.stage": to, "system.attributes.release.turns": 0, "system.attributes.release.rounds": to ? 100 : 0,
    "system.attributes.release.firstTime": false
  });
  await actor.unsetFlag(ID, "signatureUsed");
  await syncWeapons(actor);
  const chips = [reason];
  if ( flawsOf(actor, forge, id).includes("cold-hands") ) {
    const dmg = 2 * (actor.system.details.level ?? 0);
    await actor.toggleStatusEffect("staggered", { active: true });
    await actor.update({ "system.attributes.hp.value": Math.max(0, a.hp.value - dmg) });
    chips.push(`Cold Hands: ${dmg}`);
  }
  return postCard(actor, {
    title: game.i18n.format("BNS.ReleaseEnds", { name: forge.names?.[id] || RACES[raceOf(actor)]?.releases[id] || "Release" }),
    chips, body: stage === 3 ? `<p>${game.i18n.localize("BNS.PriceReminder")}</p>` : ""
  });
}

/** The Overlay of a hybrid. */
export async function toggleOverlay(actor) {
  const a = A(actor);
  const soul = sleepingSoul(actor);
  if ( !soul ) return warn(game.i18n.localize("BNS.NoSleepingSoul"));
  if ( isLost(actor) ) return warn("It does not listen to you.");
  const data = DATA.overlays.get(soul.system.parentRace);
  if ( a.release.overlay > 0 ) {
    await actor.update({ "system.attributes.release.overlay": 0 });
    return postCard(actor, { title: game.i18n.format("BNS.ReleaseEnds", { name: data.name }), item: soul });
  }
  if ( !soul.system.awakened ) return warn(game.i18n.localize("BNS.SoulAsleep"));
  if ( a.release.usedOverlay ) {
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: data.name }, content: `<p>${game.i18n.localize("BNS.UsedShort")}</p>`, rejectClose: false });
    if ( !ok ) return;
  }
  if ( !(await spend(actor, "stamina", 2)) ) return;
  const rounds = R.overlayRounds(a.tier.base, hasFeature(actor, "longer-together") ? 2 : 0);
  await actor.update({ "system.attributes.release.overlay": rounds, "system.attributes.release.usedOverlay": a.release.usedOverlay + 1 });
  return postCard(actor, {
    title: data.name, item: soul, big: true, kicker: soul.name, chips: ["2 Stamina", `${rounds} ${game.i18n.localize("BNS.Rounds")}`, `Tier ${A(actor).tier.current}`],
    body: `<p>${data.text}</p>`, flags: { releaseFx: { name: data.name, command: "", race: soul.system.parentRace, stage: 2, voice: forgeOf(soul)?.voices?.overlay || "" } }
  });
}

/* -------------------------------------------- */
/*  Sealed Blade                                */
/* -------------------------------------------- */

export async function commandCheck(actor, item, { purpose="" }={}) {
  const f = forgeOf(item);
  const a = A(actor);
  if ( f.loyalty >= 5 ) return { success: true, margin: 10 };
  const adv = hasFeature(actor, "blade-master-path-of-two-blades") || !!actor.items.find(i => (i.type === "subclass") && (i.system.identifier === "path-of-two-blades"));
  const dis = (f.hunger >= 3) && (f.hunger < 6);
  const bonus = a.prof + a.soul.mod + (f.loyalty ?? 0) + (hasFeature(actor, "blade-whisperer") ? 2 : 0);
  const dc = R.BLADE_DC[Math.clamp(f.bladeTier ?? 1, 1, 7)] + (f.asleep ? 2 : 0);
  const roll = await d20(bonus, { mode: (adv ? 1 : 0) - (dis ? 1 : 0), actor, flavor: `${item.name}: Command Check (DC ${dc})${purpose ? ` · ${purpose}` : ""}` });
  const margin = roll.total - dc;
  const success = margin >= 0;
  if ( !success ) await setHunger(item, (f.hunger ?? 0) + 1);
  await postCard(actor, {
    title: game.i18n.localize(success ? "BNS.BladeObeys" : margin <= -10 ? "BNS.BladeOpposite" : "BNS.BladeRefuses"), item,
    chips: [`${roll.total} / DC ${dc}`, `Loyalty ${f.loyalty}: ${LOYALTY_NAMES[f.loyalty ?? 0]}`]
  });
  return { success, margin };
}

export async function setHunger(item, value) {
  const f = forgeOf(item);
  const actor = item.actor;
  const top = actor && hasFeature(actor, "blade-whisperer") ? 7 : (f.name === "gula" || /^Gula/.test(item.name)) ? 8 : 6;
  const cap = (f.loyalty >= 5) ? 3 : top;
  value = Math.clamp(value, 0, cap);
  await item.update({ [`flags.${ID}.forge.hunger`]: value });
  if ( actor && (value >= top) ) {
    await actor.toggleStatusEffect("berserk", { active: true });
    await actor.update({ "system.attributes.release.blade": 10, "system.attributes.release.stage": 0 });
    await syncWeapons(actor);
    await postCard(actor, { title: "Takeover", item, big: true, kicker: item.name, body: `<p>${game.i18n.localize("BNS.TakeoverText")}</p>`, flags: { releaseFx: { name: "Takeover", command: "", race: "hollow", stage: 3 } } });
  }
}

export async function toggleBlade(actor) {
  const a = A(actor);
  const item = findForge(actor, "sealed");
  if ( !item ) return warn(game.i18n.localize("BNS.NoSealedBlade"));
  const f = forgeOf(item);
  if ( a.release.blade > 0 ) {
    await actor.update({ "system.attributes.release.blade": 0 });
    await syncWeapons(actor);
    return postCard(actor, { title: game.i18n.format("BNS.BladeSealed", { name: item.name }), item });
  }
  const limit = f.evolutions?.includes("deep-breath") ? 2 : 1;
  const pick = await ask({
    title: `${item.name}: ${game.i18n.localize("BNS.Unseal")}`, icon: "fa-solid fa-link-slash",
    content: `<ul class="facts"><li><b>2</b> Stamina</li><li><b>${f.loyalty}</b> Loyalty</li><li><b>${f.hunger}</b> Hunger</li></ul>
      ${a.release.usedBlade >= limit ? `<p class="problem">${game.i18n.localize("BNS.UsedShort")}</p>` : ""}
      <div class="checks"><label><input type="checkbox" name="check" ${f.loyalty <= 1 ? "checked" : ""} ${f.loyalty >= 5 ? "disabled" : ""}> ${game.i18n.localize("BNS.NeedsCheck")}</label></div>`,
    buttons: [{ action: "go", label: game.i18n.localize("BNS.Unseal"), icon: "fa-solid fa-link-slash" }]
  });
  if ( !pick || !(await spend(actor, "stamina", 2)) ) return;
  await actor.update({ "system.attributes.release.usedBlade": a.release.usedBlade + 1 });
  if ( pick.check && !(await commandCheck(actor, item, { purpose: game.i18n.localize("BNS.Unseal") })).success ) return;
  const shared = f.evolutions?.includes("shared-body") && (f.loyalty >= 4);
  const keep = shared ? Math.min(1, a.release.stage) : 0;
  const update = { "system.attributes.release.blade": 10, "system.attributes.release.stage": keep };
  if ( raceOf(actor) === "quincy" ) update["system.attributes.hp.value"] = Math.max(0, a.hp.value - (actor.system.details.level ?? 0));
  await actor.update(update);
  await syncWeapons(actor);
  await setHunger(item, (f.hunger ?? 0) + 1);
  const names = (f.effects?.blade ?? []).map(id => DATA.effects.get(id)?.name).filter(Boolean);
  return postCard(actor, {
    title: item.name, item, big: true, picture: pictureOf(item), kicker: game.i18n.localize("BNS.Unsealed"), chips: ["2 Stamina", "10 rounds", `Tier ${A(actor).tier.current}`, `Hunger ${forgeOf(item).hunger}`],
    body: names.length ? `<p>${names.join(" · ")}</p>` : "", flags: { releaseFx: { name: f.hollowName || item.name, command: "", race: "blade", stage: 2, voice: f.voices?.blade || "" } }
  });
}

export async function bladeBite(actor) {
  const item = findForge(actor, "sealed");
  if ( !item ) return;
  const f = forgeOf(item);
  const key = f.evolutions?.includes("second-mouth") ? "bite" : null;
  if ( key ) { if ( !(await oncePerTurn(actor, "bite", "Bite")) ) return; await markTurn(actor, "bite"); }
  else {
    const c = game.combat?.id;
    if ( c && (actor.getFlag(ID, "biteCombat") === c) ) return warn(game.i18n.localize("BNS.OncePerCombat"));
    if ( c ) await actor.setFlag(ID, "biteCombat", c);
  }
  const heal = 2 * (f.bladeTier ?? 1);
  await actor.applyDamage(-heal);
  return postCard(actor, { title: "Bite", item, chips: [`+${heal} HP`] });
}

/* -------------------------------------------- */
/*  Maneuvers and general actions               */
/* -------------------------------------------- */

export const MANEUVERS = {
  extraStrike: { cost: 1, icon: "fa-solid fa-khanda", kind: "attack" },
  heavyBlow: { cost: 1, max: 3, icon: "fa-solid fa-hammer", kind: "attack" },
  pursue: { cost: 1, icon: "fa-solid fa-person-running", kind: "attack" },
  combined: { cost: 3, icon: "fa-solid fa-people-arrows", kind: "attack" },
  guard: { cost: 2, icon: "fa-solid fa-shield-halved", kind: "defense", flag: "guard" },
  evade: { cost: 2, icon: "fa-solid fa-wind", kind: "defense", flag: "evade" },
  intercept: { cost: 2, icon: "fa-solid fa-people-pulling", kind: "defense" },
  counter: { cost: 3, icon: "fa-solid fa-rotate-left", kind: "defense" },
  step: { cost: 1, icon: "fa-solid fa-bolt-lightning", kind: "move" }
};

export async function useManeuver(actor, key) {
  const m = MANEUVERS[key];
  if ( !m ) return;
  if ( actor.statuses.has("berserk") && ["guard", "evade", "intercept"].includes(key) ) return warn(game.i18n.localize("BNS.BerserkBlocks"));
  if ( (key === "step") && actor.statuses.has("bound") ) return warn(game.i18n.localize("BNS.BoundBlocks"));
  if ( actor.statuses.has("staggered") && (m.kind === "defense") ) return warn(game.i18n.localize("BNS.StaggeredBlocks"));
  let cost = m.cost;
  if ( m.max ) {
    const heavy = actor.items.some(i => forgeOf(i)?.form === "great-blade" && i.system.equipped);
    const pick = await ask({
      title: game.i18n.localize(`BNS.Maneuver.${key}`), icon: m.icon,
      content: `<div class="ranks">${[1, 2, 3].map(n => `<label class="rank"><input type="radio" name="n" value="${n}" ${n === 1 ? "checked" : ""}><b>${n}</b><span>${15 * n} ft.</span><em>${Math.max(1, n - (heavy ? 1 : 0))} S</em></label>`).join("")}</div>`,
      buttons: [{ action: "go", label: game.i18n.localize("BNS.Use"), icon: m.icon }]
    });
    if ( !pick ) return;
    cost = Number(pick.n);
    m.power = cost;
    if ( heavy ) cost = Math.max(1, cost - 1);
  }
  const reasons = [];
  if ( key === "step" ) {
    // Shihoin Clan: the first step of a combat is free and goes twice as far, before anything else pays for it
    const goddess = hasFeature(actor, "clan-shihoin") && game.combat && combatFree(actor, "goddessSteps");
    const free = goddess ? "Goddess Steps: twice the distance" : actor.bleach.freeStep ? "Living Armor"
      : activeEffects(actor).some(e => e.effect.id === "light-step") && !turnState(actor).used.includes("step") ? "Light Step"
        : hasFeature(actor, "art-hoho") && game.combat && (actor.getFlag(ID, "stepCombat") !== game.combat.id) ? "Hoho"
          : hasFeature(actor, "first-to-move") && (game.combat?.round === 1) ? "First to Move"
            : hasFeature(actor, "phantom-weightless") && game.combat?.started && !turnState(actor).used.includes("step") ? "Weightless" : "";
    if ( free ) { cost = 0; reasons.push(free); }
    if ( goddess ) await markCombat(actor, "goddessSteps");
    if ( free === "Hoho" ) await actor.setFlag(ID, "stepCombat", game.combat.id);
    await markTurn(actor, "step");
  }
  if ( key === "extraStrike" ) {
    const limit = A(actor).tier.current >= 5 ? 2 : 1;
    const used = turnState(actor).used.filter(x => x.startsWith("strike")).length;
    if ( used >= limit ) { if ( !(await oncePerTurn(actor, `strike${used - 1}`, game.i18n.localize("BNS.Maneuver.extraStrike"))) ) return; }
    else await markTurn(actor, `strike${used}`);
    if ( hasFeature(actor, "blade-master-path-of-the-storm-first-thunder") && game.combat && (actor.getFlag(ID, "strikeCombat") !== game.combat.id) ) {
      cost = 0; reasons.push("First Thunder");
      await actor.setFlag(ID, "strikeCombat", game.combat.id);
    }
  }
  if ( key === "evade" ) {
    if ( hasFeature(actor, "phantom-slip-away") ) { cost = 1; reasons.push("Slip Away"); }
    if ( hasFeature(actor, "untouchable") && combatFree(actor, "evade") ) { cost = 0; reasons.push("Untouchable"); await markCombat(actor, "evade"); }
  }
  if ( (key === "intercept") && hasFeature(actor, "brawler-style-of-the-mountain-human-shield") ) { cost = 0; reasons.push("Human Shield"); }
  if ( (key === "combined") && hasFeature(actor, "perfect-timing") ) { cost -= 1; reasons.push(`Perfect Timing: +${2 * A(actor).tier.current} damage`); }
  if ( (key === "heavyBlow") && hasFeature(actor, "brawler-shockwave") ) { cost = Math.max(1, cost - 1); reasons.push("Shockwave"); }
  if ( (key === "extraStrike") && cost && hasFeature(actor, "bare-hands") && combatFree(actor, "bareHands")
    && actor.items.some(i => (i.type === "weapon") && i.system.equipped && (i.system.type?.value === "natural")) ) { cost = 0; reasons.push("Bare Hands"); await markCombat(actor, "bareHands"); }
  if ( !(await spend(actor, "stamina", cost)) ) return;
  if ( m.flag ) await actor.setFlag(ID, m.flag, true);
  const buttons = [];
  if ( key === "heavyBlow" ) {
    const mod = Math.max(actor.system.abilities.str.mod, actor.system.abilities.dex.mod);
    const dc = 8 + A(actor).prof + mod;
    buttons.push({ bns: "saves", label: `Strength DC ${dc}`, ability: "str", dc, conditions: "launched", half: 0 });
    reasons.push(`Launched ${15 * m.power} ft.`);
  }
  const race = raceOf(actor);
  const title = key === "step" ? (RACES[race]?.step ?? "High-Speed Step") : game.i18n.localize(`BNS.Maneuver.${key}`);
  return postCard(actor, {
    title, kicker: key === "step" ? "High-Speed Step" : game.i18n.localize("BNS.Maneuvers"), chips: [cost ? `${cost} Stamina` : game.i18n.localize("BNS.Free"), ...reasons],
    body: `<p>${game.i18n.localize(`BNS.ManeuverText.${key}`)}</p>`, buttons
  });
}

export async function drawBreath(actor) {
  const a = A(actor);
  if ( a.soul.breath >= a.soul.breathMax ) return warn(game.i18n.localize("BNS.NoBreathLeft"));
  if ( actor.statuses.has("soulWounded") ) return warn(game.i18n.localize("BNS.SoulWoundedBlocks"));
  const quincy = (raceOf(actor) === "quincy");
  const n = Math.max(1, a.tier.base) + (quincy ? 2 : 0);
  const rich = quincy && await foundry.applications.api.DialogV2.confirm({
    window: { title: game.i18n.localize("BNS.DrawBreath") }, content: `<p>${game.i18n.localize("BNS.RichPlace")}</p>`, rejectClose: false, no: { default: true }
  });
  const roll = await (new Roll(rich ? `${n * 6} + ${a.soul.mod}` : `${n}d6 + ${a.soul.mod}`)).evaluate();
  await actor.update({ "system.attributes.soul.breath": a.soul.breath + 1 });
  const got = await gain(actor, "reiryoku", roll.total);
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `${game.i18n.localize("BNS.DrawBreath")}: +${got} Reiryoku (${a.soul.breathMax - a.soul.breath - 1}/${a.soul.breathMax})` });
}

export async function useResolve(actor) {
  if ( available(actor, "resolve") < 1 ) return warn(game.i18n.localize("BNS.NoResolve"));
  const pick = await ask({
    title: game.i18n.localize("BNS.Resolve"), icon: "fa-solid fa-heart",
    content: ["gap", "stand", "save"].map((o, i) => `<label class="option"><input type="radio" name="use" value="${o}" ${i ? "" : "checked"}><span>${game.i18n.localize(`BNS.ResolveUse.${o}`)}</span></label>`).join(""),
    buttons: [{ action: "go", label: game.i18n.localize("BNS.Use"), icon: "fa-solid fa-heart" }]
  });
  if ( !pick || !(await spend(actor, "resolve", 1)) ) return;
  if ( pick.use === "gap" ) await actor.setFlag(ID, "resolveTurns", 2);
  if ( (pick.use === "stand") && (A(actor).hp.value <= 0) ) await actor.update({ "system.attributes.hp.value": 1 });
  if ( hasFeature(actor, "heart-on-fire") ) await actor.applyDamage(-3 * (actor.system.details.level ?? 0));
  return postCard(actor, { title: game.i18n.localize("BNS.Resolve"), big: true, body: `<p>${game.i18n.localize(`BNS.ResolveUse.${pick.use}`)}</p>` });
}

/** From a Gap of 4 on, nobody stays on their feet. Runs on the computer of the GM, because players cannot change others. */
export async function crushAtOnce(message) {
  const source = await fromUuid(message.getFlag(ID, "actorUuid"));
  for ( const h of message.getFlag(ID, "pressure") ?? [] ) {
    if ( h.always?.length ) await crush((await fromUuid(h.uuid))?.actor, h.always, source, message.getFlag(ID, "heldPressure"));
  }
}

/** The conditions of a Pressure. They end with the next turn of the source, or when the GM lets go. */
export async function crush(actor, conditions, source, held="") {
  if ( !actor ) return;
  const fresh = conditions.filter(c => !actor.statuses.has(c));
  await applyConditions(actor, conditions);
  const before = actor.getFlag(ID, "pressed")?.conditions ?? [];
  await actor.setFlag(ID, "pressed", { by: source?.uuid ?? "", held: held && (held === heldPressure()?.id) ? held : "", conditions: Array.from(new Set([...fresh, ...before])) });
}

export async function exertPressure(actor) {
  // Only the GM can hold it. The same button ends it again.
  let hold = false, awake = false, sure = false;
  if ( game.user.isGM ) {
    if ( heldPressure()?.actor === actor.uuid ) return endPressure();
    const pick = await ask({
      title: `${game.i18n.localize("BNS.ExertPressure")}: ${actor.name}`, content: `<p>${game.i18n.localize("BNS.PressureHoldText")}</p>
        <div class="checks"><label><input type="checkbox" name="awake" checked> ${game.i18n.localize("BNS.PressureAwake")}</label>
        <label><input type="checkbox" name="sure"> ${game.i18n.localize("BNS.PressureSure")}</label></div>`,
      buttons: [{ action: "once", label: game.i18n.localize("BNS.PressureOnce"), icon: "fa-solid fa-burst" }, { action: "hold", label: game.i18n.localize("BNS.PressureHold"), icon: "fa-solid fa-infinity" }]
    });
    if ( !pick ) return;
    hold = pick.action === "hold";
    awake = hold && !!pick.awake;
    sure = !!pick.sure;
  }
  const a = A(actor);
  const presence = hasFeature(actor, "soul-reaper-evolution-4") && game.combat && (actor.getFlag(ID, "pressureCombat") !== game.combat.id);
  const quiet = !presence && hasFeature(actor, "overwhelming-presence") && combatFree(actor, "pressure");
  if ( !(await spend(actor, "stamina", presence || quiet ? 0 : 1)) ) return;
  if ( quiet ) await markCombat(actor, "pressure");
  const dc = a.soul.dc + (actor.bleach?.pressure ?? 0);
  if ( presence ) await actor.setFlag(ID, "pressureCombat", game.combat.id);
  const range = a.tier.current >= 4 ? 60 : 30;
  const fear = activeEffects(actor).some(e => e.effect.id === "fear");
  const self = actor.getActiveTokens()[0];
  let tokens = Array.from(game.user.targets);
  // Without targets it hits everybody in range, friends as well. Tokens the GM has hidden stay a secret.
  if ( !tokens.length && self ) tokens = canvas.tokens.placeables.filter(t => (t !== self) && t.actor?.system.attributes?.tier
    && !t.document.hidden && (canvas.grid.measurePath([self.center, t.center]).distance <= range));
  const hit = [], stand = [];
  for ( const t of tokens ) {
    const other = t.actor?.system?.attributes?.tier?.current ?? 0;
    const gap = a.tier.current - other;
    const effect = (gap > 0) || !fear || (gap < 0) ? R.pressureEffect(gap) : { sure: [], save: ["pressured"] };
    let conditions = awake ? effect.save.filter(c => c !== "unconscious") : effect.save;
    let always = effect.sure;
    if ( sure ) { always = [...always, ...conditions]; conditions = []; }
    if ( conditions.length || always.length ) hit.push({ uuid: t.document.uuid, name: t.name, conditions, always, gap });
    else stand.push(t.name);
  }
  const scene = pressureScene(actor, self, hit);
  if ( hold ) await holdPressure(scene, actor);
  const heldId = hold ? heldPressure()?.id ?? "" : "";
  const roll = hit.some(h => h.conditions.length);
  const line = h => [h.always.map(conditionLabel).join(", "), h.conditions.length ? `${h.always.length ? `${game.i18n.localize("BNS.PressureFailed")} ` : ""}${h.conditions.map(conditionLabel).join(", ")}` : ""].filter(Boolean).join(". ");
  return postCard(actor, {
    title: game.i18n.localize("BNS.ExertPressure"), kicker: `Tier ${a.tier.current} · ${range} ft.`, chips: [presence ? "Captain's Presence" : quiet ? "Overwhelming Presence" : "1 Stamina", hit.length && !roll ? game.i18n.localize("BNS.PressureNoSave") : `DC ${dc}`],
    body: (hit.length ? `<ul>${hit.map(h => `<li><b>${esc(h.name)}</b>: ${line(h)}</li>`).join("")}</ul>` : `<p>${game.i18n.localize("BNS.PressureNobody")}</p>`)
      + (stand.length ? `<p>${game.i18n.localize("BNS.PressureStand")} ${stand.map(esc).join(", ")}</p>` : ""),
    buttons: roll ? [{ bns: "pressure", label: `Constitution DC ${dc}`, dc }] : [], flags: { pressure: hit, ...(hold ? { heldPressure: heldId } : { pressureFx: scene }) }
  });
}

export async function senseReiatsu(actor) {
  const a = A(actor);
  const lines = [];
  const self = actor.getActiveTokens()[0];
  for ( const t of canvas?.tokens?.placeables ?? [] ) {
    const o = t.actor?.system?.attributes?.tier?.current;
    if ( !t.actor || (t.actor === actor) || !o ) continue;
    const hidden = t.actor.getFlag(ID, "hidden");
    if ( hidden ) { lines.push(`<li class="gm"><b>${esc(t.name)}</b>: hides (${hidden})</li>`); continue; }
    if ( o - a.tier.current >= 4 ) { lines.push(`<li><b>${esc(t.name)}</b>: ${game.i18n.localize("BNS.SenseNothing")}</li>`); continue; }
    const rel = o > a.tier.current ? "BNS.Higher" : o < a.tier.current ? "BNS.Lower" : "BNS.Equal";
    const dist = self ? Math.round(canvas.grid.measurePath([self.center, t.center]).distance) : null;
    lines.push(`<li><b>${esc(t.name)}</b>: ${game.i18n.localize(rel)}${dist !== null ? `, ${dist} ft.` : ""}</li>`);
  }
  return postCard(actor, {
    title: game.i18n.localize("BNS.SenseReiatsu"), chips: [R.sensingRange(a.tier.current)], whisper: [game.user.id, ...ChatMessage.getWhisperRecipients("GM").map(u => u.id)],
    body: lines.length ? `<ul>${lines.join("")}</ul>` : `<p>${game.i18n.localize("BNS.SenseEmpty")}</p>`
  });
}

export async function hideReiatsu(actor) {
  if ( actor.getFlag(ID, "hidden") ) { await actor.unsetFlag(ID, "hidden"); return postCard(actor, { title: game.i18n.localize("BNS.ShowReiatsu") }); }
  if ( forgeOf(findForge(actor, "spirit"))?.nature === "the-sleepless" ) return warn("The Sleepless cannot be hidden.");
  const rolls = await actor.rollSkill({ skill: "rea", advantage: hasFeature(actor, "quiet-soul") });
  const total = rolls?.[0]?.total;
  if ( total !== undefined ) await actor.setFlag(ID, "hidden", total);
}

export async function holdBack(actor, value) {
  await actor.update({ "system.attributes.tier.held": Math.clamp(value, 0, A(actor).tier.base) });
}

/* -------------------------------------------- */
/*  Clash                                       */
/* -------------------------------------------- */

export async function startClash(actor, { rank=0, uuid="", charged=false }={}) {
  const target = Array.from(game.user.targets)[0]?.actor;
  const techniques = actor.items.filter(i => (i.type === "technique") && i.system.damage).sort((a, b) => a.system.rank - b.system.rank);
  const bm = actor.classes?.["blade-master"]?.system.levels ?? 0;
  const mm = actor.classes?.marksman?.system.levels ?? 0;
  const weaponRank = Math.max(bm >= 17 ? 5 : bm >= 10 ? 3 : 1, mm >= 17 ? 5 : mm >= 9 ? 3 : 1);
  const a = A(actor);
  const pick = await ask({
    title: game.i18n.localize("BNS.Clash"), icon: "fa-solid fa-khanda", width: 480,
    content: `
      <label class="wide">${game.i18n.localize("BNS.ClashWith")}<select name="with">
        <option value="weapon">${game.i18n.localize("BNS.WeaponOrFist")} (Rank ${weaponRank})</option>
        ${techniques.map(t => `<option value="${t.id}" ${t.uuid === uuid ? "selected" : ""}>${esc(t.name)} (Rank ${t.system.rank}, ${t.system.price} R)</option>`).join("")}</select></label>
      <div class="grid2">
        <label>${game.i18n.localize("BNS.CastRank")}<input type="number" name="rank" min="0" max="6" value="${rank}" placeholder="0"></label>
        <label>${game.i18n.localize("BNS.ExtraBonus")}<input type="number" name="bonus" value="${(actor.bleach?.clash ?? 0)}"></label>
        <label>${game.i18n.localize("BNS.EnemyRank")}<input type="number" name="otherRank" min="1" max="6" value="1"></label>
        <label>${game.i18n.localize("BNS.EnemyTier")}<input type="number" name="otherTier" min="0" max="8" value="${target?.system.attributes.tier?.current ?? a.tier.current}"></label>
        <label>${game.i18n.localize("BNS.EnemyBonus")}<input type="number" name="otherBonus" value="${target ? (target.system.attributes.prof ?? 0) + Math.max(target.system.attributes.soul?.mod ?? 0, target.system.abilities?.str?.mod ?? 0, target.system.abilities?.dex?.mod ?? 0) : 5}"></label>
        <label>${game.i18n.localize("BNS.Stamina")}<input type="number" name="stamina" min="0" value="${uuid ? 0 : bm >= 9 ? 1 : 2}"></label>
      </div>
      <div class="checks">
        <label><input type="checkbox" name="charged" ${charged ? "checked" : ""}> ${game.i18n.localize("BNS.Charged")} (+2)</label>
        <label><input type="checkbox" name="pay" ${uuid ? "" : "checked"}> ${game.i18n.localize("BNS.PayTechnique")}</label>
      </div>
      <p class="hint">${target ? game.i18n.format("BNS.ClashTarget", { name: esc(target.name) }) : game.i18n.localize("BNS.ClashNoTarget")}</p>`,
    buttons: [{ action: "go", label: game.i18n.localize("BNS.Clash"), icon: "fa-solid fa-khanda" }]
  });
  if ( !pick ) return;
  const item = actor.items.get(pick.with);
  const ownRank = Math.max(item ? item.system.rank : weaponRank, pick.rank || 0);
  if ( !(await spend(actor, "stamina", pick.stamina)) ) return;
  if ( item && pick.pay && !(await spend(actor, "reiryoku", R.techniqueCost(ownRank, { stars: item.system.stars }))) ) return;
  const mod = item ? techniqueStats(actor, item).mod : Math.max(actor.system.abilities.str.mod, actor.system.abilities.dex.mod);
  const tier = a.tier.current;
  const own = a.prof + mod + R.clashModifier({ ownRank, otherRank: pick.otherRank, ownTier: tier, otherTier: pick.otherTier, charged: pick.charged, bonus: pick.bonus });
  const other = pick.otherBonus + R.clashModifier({ ownRank: pick.otherRank, otherRank: ownRank, ownTier: pick.otherTier, otherTier: tier });
  const mine = await d20(own, { post: false });
  const theirs = await d20(other, { post: false });
  const margin = mine.total - theirs.total;
  const result = R.clashResult(margin);
  const winner = margin > 0 ? actor.name : margin < 0 ? (target?.name ?? game.i18n.localize("BNS.Enemy")) : "";
  const text = result.tie ? "BNS.ClashTie" : result.launch ? "BNS.ClashCrush" : result.conditions.length ? "BNS.ClashStagger" : "BNS.ClashWin";
  const loser = margin > 0 ? target : margin < 0 ? actor : null;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), rolls: [mine, theirs], sound: CONFIG.sounds.dice,
    flags: { [ID]: { card: true, actorUuid: actor.uuid, targets: loser ? [loser.uuid] : [] } },
    content: `<div class="bns-card clash" data-race="${raceOf(actor) || "none"}">
      <h3>${game.i18n.localize("BNS.Clash")}</h3>
      <div class="versus"><div class="${margin > 0 ? "win" : ""}"><b>${mine.total}</b><span>${esc(actor.name)}</span><em>${esc(item?.name ?? "")} d20 ${natural(mine)} ${sign(own)}</em></div>
      <i class="fa-solid fa-khanda"></i>
      <div class="${margin < 0 ? "win" : ""}"><b>${theirs.total}</b><span>${esc(target?.name ?? game.i18n.localize("BNS.Enemy"))}</span><em>d20 ${natural(theirs)} ${sign(other)}</em></div></div>
      <p>${game.i18n.format(text, { winner: esc(winner), margin: Math.abs(margin) })}</p>
      ${result.conditions.length && loser ? `<footer><button type="button" data-bns="conditions" data-conditions="${[...result.conditions, ...(result.launch ? ["launched"] : [])].join(",")}"><i class="fa-solid fa-link"></i> ${game.i18n.localize("BNS.ApplyToLoser")}</button></footer>` : ""}
    </div>`
  });
  if ( (margin > 0) && hasFeature(actor, "duelists-eye") ) await gain(actor, "stamina", 1);
  if ( (margin > 0) && item ) return useTechnique(item, { quick: { action: "cast", rank: Math.max(item.system.rank, ownRank), discount: -99 } });
}

/* -------------------------------------------- */
/*  Medicine and thrown things                  */
/* -------------------------------------------- */

async function consume(item) {
  const q = item.system.quantity ?? 1;
  return item.update({ "system.quantity": Math.max(0, q - 1) });
}

export async function useRestore(item) {
  if ( (item.system.quantity ?? 1) < 1 ) return warn(game.i18n.localize("BNS.NoneLeft"));
  const user = item.actor;
  const target = Array.from(game.user.targets)[0]?.actor;
  const actor = target?.isOwner ? target : user;
  const restore = item.flags[ID].restore;
  const chips = [];
  for ( const [key, formula] of Object.entries(restore) ) {
    const roll = await (new Roll(String(formula), { tier: A(actor).tier?.base ?? 0 })).evaluate();
    if ( key === "hp" ) { await actor.applyDamage(-roll.total); chips.push(`+${roll.total} HP`); }
    else if ( key === "temp" ) { await actor.applyTempHP(roll.total); chips.push(`${roll.total} ${game.i18n.localize("BNS.TempHP")}`); }
    else chips.push(`+${await gain(actor, key, roll.total)} ${game.i18n.localize(`BNS.${key.capitalize()}`)}`);
  }
  await consume(item);
  return postCard(user, { title: item.name, item, kicker: actor === user ? "" : actor.name, chips, body: item.system.description.value, open: false });
}

export async function useBurst(item) {
  if ( (item.system.quantity ?? 1) < 1 ) return warn(game.i18n.localize("BNS.NoneLeft"));
  const actor = item.actor;
  const b = item.flags[ID].burst;
  const card = await postCard(actor, {
    title: item.name, item, body: item.system.description.value,
    buttons: [{ bns: "saves", label: `${CONFIG.DND5E.abilities[b.save].label} DC ${b.dc}`, ability: b.save, dc: b.dc, half: b.half ? 1 : 0, conditions: "" }]
  });
  const message = await postDamage(actor, b.damage, b.type, item.name, { meta: { item: true, ignoreGap: true } });
  if ( message ) await card.setFlag(ID, "damageIds", [message.id]);
  return consume(item);
}

/* -------------------------------------------- */
/*  Buttons on chat cards                       */
/* -------------------------------------------- */

function cardTargets(message) {
  const uuids = message.getFlag(ID, "targets")?.length ? message.getFlag(ID, "targets") : targetUuids();
  const docs = uuids.map(u => fromUuidSync(u)).filter(Boolean);
  const list = docs.length ? docs : (canvas?.tokens?.controlled ?? []).map(t => t.document);
  return list.map(d => ({ name: d.name, actor: d.actor ?? d })).filter(t => t.actor?.system?.attributes?.hp && t.actor.isOwner);
}

export async function onCardAction(message, el) {
  const d = el.dataset;
  const source = await fromUuid(message.getFlag(ID, "actorUuid"));
  if ( d.bns === "clash" ) {
    const responder = canvas.tokens.controlled[0]?.actor ?? game.user.character;
    if ( !responder?.isOwner ) return warn(game.i18n.localize("BNS.SelectToken"));
    return startClash(responder, responder === source ? { rank: Number(d.rank), uuid: d.uuid, charged: d.charged === "1" } : {});
  }
  if ( d.bns === "pressure" ) {
    for ( const h of message.getFlag(ID, "pressure") ?? [] ) {
      const actor = (await fromUuid(h.uuid))?.actor;
      if ( !actor?.isOwner || !h.conditions.length ) continue;
      if ( await rollSave(actor, "con", Number(d.dc), source, message, h.conditions) ) continue;
      await crush(actor, h.conditions, source, message.getFlag(ID, "heldPressure"));
    }
    return;
  }
  if ( d.bns === "feature" ) return (await fromUuid(d.uuid))?.use();
  if ( d.bns === "lostCall" ) return callName(source);
  if ( d.bns === "lostEnd" ) return game.user.isGM ? endLost(source, { reason: "" }) : null;
  const targets = cardTargets(message);
  if ( !targets.length ) return warn(game.i18n.localize("BNS.NoTargets"));
  const conditions = (d.conditions ?? "").split(",").filter(Boolean);
  if ( d.bns === "conditions" ) { for ( const t of targets ) await applyConditions(t.actor, conditions); return; }
  if ( d.bns === "drain" ) {
    let sum = 0;
    for ( const t of targets ) {
      const loss = Math.min(Number(d.amount), t.actor.system.attributes.reiryoku?.value ?? 0);
      await t.actor.update({ "system.attributes.reiryoku.value": t.actor.system.attributes.reiryoku.value - loss });
      sum += loss;
    }
    if ( source?.isOwner ) await gain(source, "reiryoku", Math.floor(sum / 2));
    return;
  }
  if ( d.bns === "saves" ) {
    const damage = (message.getFlag(ID, "damageIds") ?? []).map(id => game.messages.get(id)).filter(Boolean);
    const lines = [];
    for ( const t of targets ) {
      const ok = await rollSave(t.actor, d.ability, Number(d.dc), source, message, conditions);
      if ( !ok ) await applyConditions(t.actor, conditions);
      if ( !ok && (d.seal === "1") ) await endRelease(t.actor, { reason: "Seal" });
      const evade = t.actor.getFlag(ID, "evade") && (d.ability === "dex") && (d.half === "1");
      if ( evade ) await t.actor.unsetFlag(ID, "evade");
      const multiplier = evade ? (ok ? 0 : 0.5) : ok ? (d.half === "1" ? 0.5 : 0) : 1;
      const before = t.actor.system.attributes.hp.value + (t.actor.system.attributes.hp.temp ?? 0);
      const report = [];
      if ( multiplier ) for ( const m of damage ) await t.actor.applyDamage(damagesOf(m), { originatingMessage: m, multiplier, bnsReport: report });
      const lost = before - t.actor.system.attributes.hp.value - (t.actor.system.attributes.hp.temp ?? 0);
      lines.push(`<li><b>${esc(t.name)}</b>: ${game.i18n.localize(ok ? "BNS.SaveMade" : "BNS.SaveFailed")}${damage.length ? `, <b>−${lost} HP</b>` : ""}
        ${damage.length && multiplier ? `<small>${damage.map(m => esc(diceText(m.rolls))).join(" · ")}${multiplier !== 1 ? ` · ×${multiplier}` : ""}${report.length ? ` · ${report.map(esc).join(" · ")}` : ""}</small>` : ""}</li>`);
    }
    return ChatMessage.create({
      speaker: message.speaker, whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
      content: `<div class="bns-card"><ul class="results">${lines.join("")}</ul></div>`
    });
  }
}

async function rollSave(actor, ability, dc, source, message, conditions=[]) {
  const gap = (actor.system.attributes.tier?.current ?? 0) - (source?.system.attributes.tier?.current ?? 0);
  const rolls = await actor.rollSavingThrow({ ability, target: dc, advantage: (gap >= 3) || (hasFeature(actor, "unshaken") && conditions.some(c => ["frightened", "pressured", "crushed"].includes(c))) }, { configure: false }, { data: { speaker: ChatMessage.getSpeaker({ actor }) } });
  return (rolls?.[0]?.total ?? 0) >= dc;
}

export async function applyConditions(actor, conditions) {
  for ( const c of conditions ) if ( !actor.statuses.has(c) ) await actor.toggleStatusEffect(c, { active: true });
}

export { BOND_NAMES, aspectOf };
