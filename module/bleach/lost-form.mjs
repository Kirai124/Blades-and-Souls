import { forgeOf, ID, isLost, sleepingSoul } from "./state.mjs";
import { ask, d20, esc, postCard, warn } from "./chat.mjs";
import { syncWeapons } from "./forge-sync.mjs";
import { playVoice } from "./media.mjs";

/**
 * Lost Forms: what waits at the bottom of a hybrid. Only the GM can see and prepare it.
 * It starts on its own when the character falls, changes the token and ends after a few rounds.
 */

export const LOST_ROUNDS = 5;
export const LOST_NAMES = {
  hollow: { name: "The Horned King", line: "What is this form?", fragment: "Not yet." },
  quincy: { name: "The Cold Angel", line: "Who is moving my hands?", fragment: "Stand up." },
  "soul-reaper": { name: "The Nameless Blade", line: "Then I will hold you.", fragment: "Do not let go of me." },
  fullbringer: { name: "The House That Loves You", line: "Nobody touches this child.", fragment: "We are here." }
};
export const LOST_TRIGGERS = {
  mask: "At 0 Hit Points while the Overlay is active", always: "At 0 Hit Points, always", friend: "When a certain person falls to 0 Hit Points", manual: "Only when I press the button"
};

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const waking = new Set();

/** The prepared form with all defaults. */
export function lostOf(actor, item=sleepingSoul(actor)) {
  if ( !item ) return null;
  const saved = forgeOf(item)?.lost ?? {};
  const base = LOST_NAMES[item.system.parentRace] ?? LOST_NAMES.hollow;
  return {
    ...saved, item, on: !!saved.on, trigger: saved.trigger || "mask", name: saved.name || base.name, line: saved.line || base.line,
    fragmentLine: saved.fragmentLine || base.fragment, defaults: base
  };
}

/** Would this character change now? `fallen` is the person who has just dropped to 0 Hit Points. */
export function lostReady(actor, fallen=actor) {
  const lost = lostOf(actor);
  if ( !lost?.on || lost.used || lost.active ) return false;
  if ( fallen !== actor ) return (lost.trigger === "friend") && (lost.friend === fallen.id);
  return (lost.trigger === "always") || ((lost.trigger === "mask") && ((actor.system.attributes.release?.overlay ?? 0) > 0));
}
/** Something is happening to this character, so no other feature has to catch the fall. */
export function lostCatches(actor) {
  return waking.has(actor.uuid) || isLost(actor) || lostReady(actor) || ((Date.now() - (lostOf(actor)?.stamp ?? 0)) < 30000);
}

/** Length of a sound file in seconds, or 0. */
export function soundLength(src) {
  if ( !src ) return Promise.resolve(0);
  return new Promise(resolve => {
    const audio = new Audio();
    const done = value => resolve(Number.isFinite(value) ? value : 0);
    audio.addEventListener("loadedmetadata", () => done(audio.duration), { once: true });
    audio.addEventListener("error", () => done(0), { once: true });
    setTimeout(() => done(0), 3000);
    audio.preload = "metadata";
    audio.src = src;
  });
}

/** Everything the screens of all players need. */
async function sceneOf(lost, fragment=false) {
  const line = fragment ? lost.fragmentLine : lost.line;
  const [scream, voice] = await Promise.all([soundLength(lost.sound), fragment ? 0 : soundLength(lost.voice)]);
  return {
    phase: "rise", sound: lost.sound || "", voice: fragment ? "" : (lost.voice || ""), line, img: fragment ? "" : (lost.portrait || lost.token || ""),
    scream: Math.clamp(scream || 4, 2.5, 20), speak: Math.clamp(Math.max(voice + 0.8, 1.6 + (line.length * 0.07)), 2.6, 14)
  };
}

export const tokensOf = actor => actor.isToken ? [actor.token]
  : Array.from(game.scenes).flatMap(s => Array.from(s.tokens).filter(t => t.actorLink && (t.actorId === actor.id)));
/** Foundry can change a token picture with a glitch. */
function tokenAnimation() {
  const type = foundry.canvas?.rendering?.filters?.TextureTransitionFilter?.TYPES?.GLITCH;
  return { animation: { duration: 1500, ...(type ? { transition: type } : {}) } };
}
export async function paintToken(token, src, ring) {
  const update = { "texture.src": src };
  if ( token.ring?.enabled && (token.ring.subject?.texture || ring) ) update["ring.subject.texture"] = ring ?? src;
  try { await token.update(update, tokenAnimation()); }
  catch ( error ) { console.warn("Blades and Souls | The token could not be changed", error); }
}

/** Start the change. Runs on the computer of the GM. */
export async function awakenLost(actor) {
  const lost = lostOf(actor);
  if ( !lost || lost.active || waking.has(actor.uuid) ) return;
  waking.add(actor.uuid);
  const key = `flags.${ID}.forge.lost`;
  try {
    const fragment = !!lost.fragment;
    const scene = await sceneOf(lost, fragment);
    // This change reaches every computer and starts the scene there
    await lost.item.update({ [`flags.${ID}.forge.kind`]: "overlay", [`${key}.used`]: true, [`${key}.stamp`]: Date.now() }, { bnsSync: true, bnsLost: scene });
    await wait(((scene.scream + scene.speak) * 1000) - 700);
    if ( fragment ) await showFragment(actor, lost, key);
    else await transform(actor, lost, key);
  }
  catch ( error ) {
    console.error("Blades and Souls | Lost Form", error);
    ui.notifications.error(`${actor.name}: the hidden form failed. ${error.message}`, { permanent: true });
  }
  finally { waking.delete(actor.uuid); }
}

/** The first sign: a piece of the mask catches the blow. The next fall brings the full form. */
async function showFragment(actor, lost, key) {
  const hp = actor.system.attributes.hp;
  await actor.update({ "system.attributes.hp.value": Math.max(1, hp.value), "system.attributes.death.success": 0, "system.attributes.death.failure": 0 });
  const down = actor.effects.filter(e => ["unconscious", "dead"].some(s => e.statuses.has(s))).map(e => e.id);
  if ( down.length ) await actor.deleteEmbeddedDocuments("ActiveEffect", down);
  await lost.item.update({ [`${key}.fragment`]: false, [`${key}.used`]: false }, { bnsSync: true });
  await postCard(actor, { title: "A Fragment", kicker: "Something has caught the blow", chips: [`${Math.max(1, hp.value)} HP`], body: "<p>For one moment, there was something white. Now it is gone.</p>" });
  return postCard(actor, { title: `${lost.name}: the first sign`, whisper: gms(), body: "<p>The hidden form is ready. It comes with the next fall.</p>" });
}

const gms = () => ChatMessage.getWhisperRecipients("GM").map(u => u.id);

async function transform(actor, lost, key) {
  const a = actor.system.attributes;
  const tokens = tokensOf(actor);
  const before = {
    img: actor.img, bonus: actor.system._source.attributes?.tier?.bonus ?? 0,
    tokens: tokens.map(t => ({ uuid: t.uuid, src: t.texture.src, ring: t.ring?.subject?.texture ?? null }))
  };
  // All conditions end
  const conditions = actor.effects.filter(e => e.statuses.size && !e.disabled).map(e => e.id);
  if ( conditions.length ) await actor.deleteEmbeddedDocuments("ActiveEffect", conditions);
  await lost.item.update({ [`${key}.active`]: { rounds: LOST_ROUNDS, before } }, { bnsSync: true });
  const hp = Math.max(a.hp.value, Math.floor(a.hp.max / 2), 1);
  const picture = lost.portrait || lost.token;
  await actor.update({
    "system.attributes.hp.value": hp, "system.attributes.death.success": 0, "system.attributes.death.failure": 0,
    "system.attributes.tier.bonus": Math.max(2, before.bonus), "system.attributes.release.overlay": LOST_ROUNDS, ...(picture ? { img: picture } : {})
  });
  if ( lost.token ) await Promise.all(tokens.map(t => paintToken(t, lost.token)));
  await actor.toggleStatusEffect("berserk", { active: true });
  await syncWeapons(actor);
  await postCard(actor, {
    title: lost.name, kicker: "It only knows one thing: you must not die", big: true, picture, icon: picture, chips: [`${hp} HP`, `Tier ${actor.system.attributes.tier.current}`],
    body: "<p>This is not the person you know. Maybe somebody can still reach them.</p>",
    buttons: [{ bns: "lostCall", icon: "fa-solid fa-comment", label: "Call their name" }]
  });
  return postCard(actor, {
    title: `${lost.name}: for the GM`, whisper: gms(), chips: [`${LOST_ROUNDS} rounds`, `Charisma DC ${15 + a.tier.base}`],
    body: `<ul><li>Berserk, and no saving throw ends it. You and the player lead the character together.</li><li>Techniques, Releases and Maneuvers cost nothing.</li>
      <li>It ends after ${LOST_ROUNDS} rounds, with the fight, at 0 Hit Points, or when an ally within 30 feet reaches them (Action, Charisma check).</li>
      <li>Then: 1 Hit Point, three levels of exhaustion, the Bond is Strained. They remember nothing.</li></ul>`,
    buttons: [{ bns: "lostEnd", icon: "fa-solid fa-stop", label: "End it now" }]
  });
}

/** Back to normal. */
export async function endLost(actor, { reason="", hp=1 }={}) {
  const soul = sleepingSoul(actor);
  const active = forgeOf(soul)?.lost?.active;
  if ( !active ) return;
  const before = active.before ?? {};
  await soul.update({
    [`flags.${ID}.forge.lost.active`]: null, [`flags.${ID}.forge.lost.stamp`]: Date.now(), ...(soul.system.awakened ? {} : { "system.awakened": true })
  }, { bnsSync: true, bnsLost: { phase: "fall" } });
  await actor.toggleStatusEffect("berserk", { active: false });
  await actor.update({
    "system.attributes.hp.value": hp, "system.attributes.tier.bonus": before.bonus ?? 0, "system.attributes.release.overlay": 0,
    "system.attributes.soul.strained": true, ...(before.img ? { img: before.img } : {})
  });
  await actor.update({ "system.attributes.exhaustion": Math.min(5, (actor.system.attributes.exhaustion ?? 0) + 3) });
  for ( const t of before.tokens ?? [] ) {
    const token = await fromUuid(t.uuid);
    if ( token ) await paintToken(token, t.src, t.ring);
  }
  await syncWeapons(actor);
  return postCard(actor, {
    title: "It is quiet again", kicker: reason, chips: [`${hp} HP`, "3 levels of exhaustion", "Bond: Strained"],
    body: "<p>They do not remember what they did. The others do.</p>"
  });
}

/** One of the last rounds has passed. */
export async function lostTurn(actor) {
  const active = forgeOf(sleepingSoul(actor))?.lost?.active;
  if ( !active ) return "";
  if ( active.rounds <= 0 ) { await endLost(actor, { reason: "The time is over" }); return ""; }
  const rounds = active.rounds - 1;
  await sleepingSoul(actor).update({ [`flags.${ID}.forge.lost.active.rounds`]: rounds }, { bnsSync: true });
  await actor.update({ "system.attributes.release.overlay": rounds + 1 });
  return `${lostOf(actor).name}: ${rounds ? `${rounds} more after this turn` : "the last turn"}`;
}

/** An ally tries to reach them. The computer of the GM ends the form if it works. */
export async function callName(source) {
  if ( !isLost(source) ) return warn(`${source?.name ?? "They"} can hear you already.`);
  const caller = canvas.tokens?.controlled[0]?.actor ?? game.user.character;
  if ( !caller?.isOwner || (caller === source) ) return warn(game.i18n.localize("BNS.SelectToken"));
  const dc = 15 + source.system.attributes.tier.base;
  const pick = await ask({
    title: `Call ${source.name}`, icon: "fa-solid fa-comment",
    content: `<p>You have to be within 30 feet. This is your Action.</p><p><label>What do you say?<input type="text" name="words" autofocus></label></p>
      <div class="checks"><label><input type="checkbox" name="reason"> The GM says: this is a good reason (advantage)</label></div>`,
    buttons: [{ action: "go", label: "Call", icon: "fa-solid fa-comment" }]
  });
  if ( !pick ) return;
  const roll = await d20(caller.system.abilities.cha?.mod ?? 0, { mode: pick.reason ? 1 : 0, actor: caller, flavor: `Charisma: ${esc(source.name)}` });
  const ok = roll.total >= dc;
  return postCard(caller, {
    title: ok ? "They hear you" : "They do not hear you", kicker: pick.words ? `“${pick.words}”` : "", chips: [`${roll.total}`],
    flags: ok ? { lostCall: source.uuid } : {}
  });
}

/* -------------------------------------------- */
/*  The scene on the screen                     */
/* -------------------------------------------- */

/** Dark, a scream, a question. No bright flashes. A boss only shakes the screen, then its Release begins. */
export async function lostFx(scene) {
  const visible = game.settings.get(ID, "releaseFx");
  const audible = game.settings.get(ID, "voiceLines");
  document.querySelectorAll(".bns-lost").forEach(el => el.remove());
  if ( scene.phase === "fall" ) {
    if ( !visible ) return;
    const el = Object.assign(document.createElement("div"), { className: "bns-lost fall" });
    document.body.append(el);
    setTimeout(() => el.remove(), 2600);
    return;
  }
  if ( audible && scene.sound ) playVoice(scene.sound);
  let el;
  if ( visible ) {
    el = document.createElement("div");
    const boss = scene.phase === "boss";
    el.className = boss ? "bns-lost boss" : "bns-lost";
    if ( scene.race ) el.dataset.race = scene.race;
    el.style.setProperty("--scream", `${scene.scream}s`);
    el.style.setProperty("--all", `${scene.scream + scene.speak}s`);
    el.innerHTML = `<div class="veil"></div><div class="slices"></div><div class="scan"></div><p></p>`;
    if ( scene.img ) for ( let i = 0; i < 4; i++ ) {
      const img = document.createElement("img");
      img.src = scene.img;
      img.alt = "";
      el.querySelector(".slices").append(img);
    }
    document.body.append(el);
    document.body.classList.add("bns-shaken");
    setTimeout(() => document.body.classList.remove("bns-shaken"), scene.scream * 1000);
    setTimeout(() => el.remove(), (scene.scream + scene.speak) * 1000);
  }
  await wait(scene.scream * 1000);
  if ( scene.phase === "boss" ) return; // The name comes with the Release itself
  if ( audible && scene.voice ) playVoice(scene.voice);
  if ( !el?.isConnected ) return;
  // The question appears letter by letter, as if somebody said it
  const p = el.querySelector("p");
  const text = `“${scene.line}”`;
  const step = Math.min(90, (scene.speak * 550) / text.length);
  for ( let i = 1; (i <= text.length) && el.isConnected; i++ ) { p.textContent = text.slice(0, i); await wait(step); }
}

/** The GM looks at the scene alone. */
export async function previewLost(actor, item) {
  return lostFx(await sceneOf(lostOf(actor, item)));
}

/* -------------------------------------------- */

const isLeader = () => game.users.activeGM?.isSelf ?? false;

export function registerLost() {
  Hooks.on("updateItem", (item, changes, options) => { if ( options.bnsLost ) lostFx(options.bnsLost); });
  Hooks.on("updateActor", (actor, changes, options) => {
    if ( !isLeader() || options.bnsImport || !foundry.utils.hasProperty(changes, "system.attributes.hp.value") || (actor.system.attributes?.hp?.value > 0) ) return;
    if ( isLost(actor) && !waking.has(actor.uuid) ) return endLost(actor, { reason: "It has fallen", hp: 0 });
    if ( lostReady(actor) ) awakenLost(actor);
    for ( const other of game.actors ) if ( (other !== actor) && lostReady(other, actor) ) awakenLost(other);
  });
  Hooks.on("createChatMessage", async message => {
    const uuid = message.getFlag(ID, "lostCall");
    if ( uuid && isLeader() ) endLost(await fromUuid(uuid), { reason: "Somebody has reached them" });
  });
  Hooks.on("deleteCombat", combat => {
    if ( isLeader() ) for ( const c of combat.combatants ) if ( isLost(c.actor) ) endLost(c.actor, { reason: "Nobody is left to fight" });
  });
}
