import TargetsField from "../data/chat-message/fields/targets-field.mjs";
import aggregateDamageRolls from "../dice/aggregate-damage-rolls.mjs";
import { ID, raceOf, RACES } from "./state.mjs";

export const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
export const sign = n => `${n >= 0 ? "+" : "−"}${Math.abs(n)}`;
export const warn = text => ui.notifications?.warn(text);

/** Post one of the black cards of the system. */
export async function postCard(actor, {
  title, kicker="", chips=[], body="", icon="", buttons=[], item=null, flags={}, big=false, whisper=null, open=true, picture=""
}={}) {
  const race = raceOf(actor);
  const src = icon || item?.img || (RACES[race] ? `systems/${ID}/assets/races/${RACES[race].icon}.webp` : actor.img);
  const button = b => {
    const data = Object.entries(b).filter(([k]) => !["label", "icon"].includes(k)).map(([k, v]) => `data-${k}="${esc(v)}"`).join(" ");
    return `<button type="button" ${data}><i class="${b.icon ?? "fa-solid fa-dice-d20"}" inert></i> ${esc(b.label)}</button>`;
  };
  const content = `
  <div class="bns-card ${big ? "big" : ""}" data-race="${race || "none"}">
    <header><img src="${src}" alt=""><div><h3>${esc(title)}</h3>${kicker ? `<span>${esc(kicker)}</span>` : ""}</div></header>
    ${picture ? `<img class="bns-pic" src="${esc(picture)}" alt="${esc(title)}">` : ""}
    ${chips.length ? `<ul class="chips">${chips.filter(Boolean).map(c => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}
    ${body ? `<details ${open ? "open" : ""}><summary>${game.i18n.localize("BNS.Details")}</summary><div class="text">${body}</div></details>` : ""}
    ${buttons.length ? `<footer>${buttons.map(button).join("")}</footer>` : ""}
  </div>`;
  const data = {
    speaker: ChatMessage.getSpeaker({ actor }), content,
    flags: { [ID]: { card: true, actorUuid: actor.uuid, itemUuid: item?.uuid ?? null, targets: targetUuids(), ...flags } }
  };
  if ( whisper ) data.whisper = whisper;
  return ChatMessage.create(data);
}

export function targetUuids() {
  return Array.from(game.user?.targets ?? []).map(t => (t.document ?? t).uuid);
}

/** Roll and post a damage or healing message that Foundry's own damage tray can apply. */
export async function postDamage(actor, formula, type, flavor, { heal=false, critical=false, meta={}, data={}, targets }={}) {
  const message = {
    create: true,
    data: {
      flavor, speaker: ChatMessage.getSpeaker({ actor }), type: heal ? "healing" : "damage",
      system: { targets: TargetsField.getDescriptors(targets ?? game.user.targets) },
      flags: { [ID]: { damage: { actorUuid: actor.uuid, ...meta, opening: critical } } }
    }
  };
  await CONFIG.Dice.DamageRoll.build({
    hookNames: ["soulDamage"], isCritical: critical,
    rolls: [{ parts: [String(formula)], data: { ...actor.getRollData(), ...data }, options: { type: heal ? "healing" : type, types: [heal ? "healing" : type] } }]
  }, { configure: false }, message);
  return message.document ?? null;
}

/** The damages stored in a damage message, in the form `Actor5e#applyDamage` expects. */
export function damagesOf(message) {
  const rolls = message.rolls.filter(r => r instanceof CONFIG.Dice.DamageRoll);
  return aggregateDamageRolls(rolls, { respectProperties: true }).map(roll => ({
    properties: new Set(roll.options.properties ?? []), type: roll.options.type, value: Math.max(0, roll.total)
  }));
}

/** d20 roll with advantage mode; returns the evaluated roll. */
export async function d20(bonus, { mode=0, flavor="", actor=null, post=true }={}) {
  const roll = new Roll(`${mode > 0 ? "2d20kh" : mode < 0 ? "2d20kl" : "1d20"} + ${Number(bonus) || 0}`);
  await roll.evaluate();
  if ( post ) await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor });
  return roll;
}
export function natural(roll) { return roll.dice[0]?.total ?? 0; }

export async function ask({ title, content, buttons, width=440, icon="fa-solid fa-burst", onReady=null }) {
  return foundry.applications.api.DialogV2.wait({
    ...(onReady ? { render: (event, dialog) => {
      const el = dialog?.element ?? event?.target?.element ?? Array.from(document.querySelectorAll(".bns-dialog")).at(-1);
      if ( el ) onReady(el);
    } } : {}),
    rejectClose: false, classes: ["bns-dialog"], position: { width }, window: { title, icon },
    content: `<div class="bns-form">${content}</div>`,
    buttons: buttons.map((b, i) => ({
      action: b.action, label: b.label, icon: b.icon, default: b.default ?? (i === 0),
      callback: (event, button) => ({ action: b.action, ...readForm(button.form) })
    }))
  });
}
function readForm(form) {
  const out = {};
  for ( const el of form.elements ) {
    if ( !el.name ) continue;
    if ( el.type === "checkbox" ) out[el.name] = el.checked;
    else if ( el.type === "radio" ) { if ( el.checked ) out[el.name] = el.value; }
    else out[el.name] = ["number", "range"].includes(el.type) ? Number(el.value) : el.value;
  }
  return out;
}

/** The single dice of a list of rolls, ready to be shown. */
export function diceOf(rolls) {
  return Array.from(rolls ?? []).map(roll => {
    const dice = (roll.dice ?? []).flatMap(term => term.results.map(r => ({
      faces: term.faces, value: r.result, max: r.result === term.faces, min: r.result === 1, off: r.active === false || !!r.discarded
    })));
    const flat = roll.total - dice.reduce((sum, d) => sum + (d.off ? 0 : d.value), 0);
    return { dice, flat: flat ? sign(flat) : "", total: roll.total, formula: roll.formula };
  }).filter(r => r.dice.length);
}
export function diceText(rolls) {
  return diceOf(rolls).map(r => `${r.dice.filter(d => !d.off).map(d => d.value).join(" + ")}${r.flat ? ` ${r.flat.replace(/^([+−])/, "$1 ")}` : ""} = ${r.total}`).join(", ");
}
