import { activeEffects, choiceFor, forgeOf, hasFeature, ID, raceOf } from "./state.mjs";
import { currentForm } from "./schema.mjs";
import { useOf } from "./effects.mjs";
import * as R from "./rules.mjs";
import * as W from "./workflows.mjs";
import { esc, postDamage, warn } from "./chat.mjs";
import { poolCost, useFeature } from "./features.mjs";

const HOURS = 3 * 60 * 60 * 1000;

/** What can follow a weapon attack that hits. Every entry has a label, a price and something to do. */
export function followUps(actor, item, { critical=false, activity=null }={}) {
  const out = [];
  const a = actor.system.attributes;
  const base = item.system.damage?.base;
  const type = Array.from(base?.types ?? [])[0] ?? "slashing";
  const unarmed = activity?.attack?.type?.classification === "unarmed";
  const extra = (formula, name) => postDamage(actor, formula, type, name, { critical, meta: { weapon: true, itemUuid: item.uuid } });
  const scale = (cls, key) => {
    const value = actor.getRollData().scale?.[cls]?.[key];
    return value?.formula ?? (value ? String(value) : "");
  };
  const add = (group, label, sub, icon, run, off=false) => out.push({ group, label, sub, icon, run, off });

  // Techniques that are part of a hit
  const reiryoku = W.available(actor, "reiryoku");
  for ( const t of actor.items.filter(i => (i.type === "technique") && (i.system.activation === "hit") && !W.isLocked(actor, i)).sort((x, y) => (x.system.rank - y.system.rank) || x.name.localeCompare(y.name)) ) {
    const s = t.system;
    const dice = R.techniqueFormula(s.damage, { rank: s.rank, castRank: s.rank, activation: s.activation, stars: s.stars, scaling: s.scaling });
    add("Techniques", t.name, [dice && `+${dice}`, `${s.price} R`].filter(Boolean).join(" · "), "fa-solid fa-burst", () => W.useTechnique(t, { critical, follow: true }), s.price > reiryoku);
  }
  // Effects of the Release that start with a hit
  for ( const e of activeEffects(actor) ) {
    const u = useOf(e.effect.id);
    if ( !u.hit ) continue;
    const cost = u.cost ? Math.ceil(R.signatureCost(a.tier.current) * u.cost) : 0;
    add("Release", e.effect.name, cost ? `${cost} R` : "", "fa-solid fa-fire", () => W.useEffect(actor, e.effect.id, e.itemId, { critical }), cost > reiryoku);
  }
  // Class features
  const once = (key, name, fn) => async () => (await W.oncePerTurn(actor, key, name)) && (await W.markTurn(actor, key), fn());
  const ambush = scale("phantom", "ambush-dice");
  if ( ambush ) add("Class", "Ambush", `+${ambush}`, "fa-solid fa-user-ninja", once("ambush", "Ambush", () => extra(ambush, "Ambush")));
  const mark = scale("marksman", "mark-die");
  if ( mark ) add("Class", "Marked target", `+${mark}`, "fa-solid fa-crosshairs", () => extra(mark, "Mark"));
  const pool = a.soul?.poolData;
  if ( pool?.id === "blade-master" ) {
    add("Class", "+1 Edge", `${pool.value} / ${pool.max}`, "fa-solid fa-khanda", once("edge", "Edge", () => actor.update({ "system.attributes.soul.pool": Math.min(pool.max, (actor.system.attributes.soul.pool ?? 0) + 1) })), pool.value >= pool.max);
    for ( const f of actor.items.filter(i => i.flags?.[ID]?.category === "swordForm") ) add("Sword Forms", f.name.replace(/ \(.*\)$/, ""), `${poolCost(f)} Edge`, "fa-solid fa-khanda", () => useFeature(f, { critical }), poolCost(f) > pool.value);
  }
  if ( (pool?.id === "brawler") && unarmed ) {
    add("Class", "+1 Momentum", `${pool.value} / ${pool.max}`, "fa-solid fa-hand-fist", () => actor.update({ "system.attributes.soul.pool": Math.min(pool.max, (actor.system.attributes.soul.pool ?? 0) + 1) }), pool.value >= pool.max);
    add("Class", "Finisher", `+${pool.value}d8`, "fa-solid fa-burst", once("finisher", "Finisher", async () => {
      const n = actor.system.attributes.soul.poolData.value;
      if ( !n ) return warn("No Momentum left.");
      await actor.update({ "system.attributes.soul.pool": 0 });
      return extra(`${n}d8`, "Finisher");
    }), !pool.value);
  }
  for ( const f of actor.items.filter(i => i.flags?.[ID]?.category === "calledShot") ) add("Called Shots", f.name, "1 Stamina", "fa-solid fa-crosshairs", once("calledShot", "Called Shot", async () => (await W.spend(actor, "stamina", 1)) && useFeature(f)), W.available(actor, "stamina") < 1);
  // Race and Feats
  const target = Array.from(game.user.targets)[0]?.actor;
  if ( hasFeature(actor, "quincy-soul-destroyer") && (!target || (raceOf(target) === "hollow")) ) add("Race", "Soul Destroyer", "+1d6 against Hollows", "fa-solid fa-cross", once("soulDestroyer", "Soul Destroyer", () => extra("1d6", "Soul Destroyer")));
  if ( actor.getFlag(ID, "allIn") ) add("Feats", "All In", `+${2 * a.prof}`, "fa-solid fa-dice", async () => { await actor.unsetFlag(ID, "allIn"); return extra(String(2 * a.prof), "All In"); });
  if ( activity && forgeOf(item) && (choiceFor(actor, "weapon-devotion")?.form === currentForm(item, actor)) ) {
    add("Feats", "Weapon Devotion", "reroll damage, take the better", "fa-solid fa-rotate", once("devotion", "Weapon Devotion", () => activity.rollDamage({ isCritical: critical }, { configure: false })));
  }
  return out;
}

/** Put the buttons below an attack in the chat. Only the owner of the attacker sees them. */
export function renderFollowUps(message, html) {
  if ( (message.type !== "attack") || (Date.now() - (message.timestamp ?? 0) > HOURS) || html.querySelector(".bns-follow") ) return;
  const actor = message.getAssociatedActor?.();
  const item = message.getAssociatedItem?.();
  const activity = message.getAssociatedActivity?.() ?? null;
  if ( !actor?.isOwner || !actor.bleach || (item?.type !== "weapon") ) return;
  const critical = !!message.rolls?.[0]?.isCritical;
  const list = followUps(actor, item, { critical, activity });
  if ( !list.length ) return;
  const box = document.createElement("details");
  box.className = "bns-follow";
  box.open = true;
  box.innerHTML = `<summary>If it hits${critical ? " (critical)" : ""}</summary>`;
  let group = "";
  let row = null;
  for ( const entry of list ) {
    if ( entry.group !== group ) {
      group = entry.group;
      row = document.createElement("div");
      row.innerHTML = `<small>${esc(group)}</small>`;
      box.append(row);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = entry.off ? "off" : "";
    button.innerHTML = `<i class="${entry.icon}" inert></i> <b>${esc(entry.label)}</b>${entry.sub ? ` <em>${esc(entry.sub)}</em>` : ""}`;
    button.addEventListener("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      try { await entry.run(); }
      finally { button.disabled = false; }
    });
    row.append(button);
  }
  (html.querySelector(".message-content") ?? html).append(box);
}

