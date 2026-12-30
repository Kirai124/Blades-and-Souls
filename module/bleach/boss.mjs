import { postCard } from "./chat.mjs";
import { findForge, forgeOf, ID, raceOf } from "./state.mjs";
import { lostFx, paintToken, soundLength, tokensOf } from "./lost-form.mjs";
import { activateRelease } from "./workflows.mjs";

/**
 * Bosses with two phases. When the Hit Points of an NPC fall below a limit, its Second Release starts on its own:
 * all conditions end, the picture changes, and the Release lasts until the end of the fight without any Upkeep.
 */

const rising = new Set();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const gms = () => ChatMessage.getWhisperRecipients("GM").map(u => u.id);

/** The settings of a boss, or null for everybody else. */
export function bossOf(actor) {
  if ( actor?.type !== "npc" ) return null;
  const saved = actor.flags?.[ID]?.boss ?? {};
  const forge = forgeOf(findForge(actor, "spirit"));
  return { on: !!saved.on, at: Math.clamp(Number(saved.at) || 50, 1, 99), token: saved.token || "", portrait: saved.portrait || "", sound: saved.sound || "", used: !!saved.used, before: saved.before ?? null,
    ready: !!forge && ((actor.system.attributes.tier?.base ?? 0) >= 4) };
}

/** Is this boss in its last form because of its settings? Then nothing ends it but the fight. */
export function bossHolds(actor) {
  const boss = bossOf(actor);
  return !!boss?.on && ((actor.system.attributes.release?.stage ?? 0) >= 2);
}

/** Do the Hit Points say that it is time? */
export function bossReady(actor) {
  const boss = bossOf(actor);
  const { hp, release } = actor.system.attributes;
  if ( !boss?.on || !boss.ready || boss.used || (release.stage >= 2) || !(hp.max > 0) || !(hp.value > 0) ) return false;
  return (hp.value / hp.max) * 100 <= boss.at;
}

/** Start the second phase. Runs on the computer of the GM. */
export async function riseBoss(actor) {
  if ( rising.has(actor.uuid) ) return;
  rising.add(actor.uuid);
  try {
    // The screens of all players shake before the new form appears
    const boss = bossOf(actor);
    const scream = Math.clamp((await soundLength(boss.sound)) || 3, 2.6, 12);
    const scene = { phase: "boss", race: raceOf(actor) || "none", sound: boss.sound, img: boss.portrait || boss.token || actor.img, scream, speak: 0.4 };
    await actor.update({ [`flags.${ID}.boss.used`]: true }, { bnsBoss: scene });
    await wait((scream * 1000) - 200);
    if ( actor.system.attributes.hp.value <= 0 ) return;
    const conditions = actor.effects.filter(e => e.statuses.size && !e.disabled).map(e => e.id);
    if ( conditions.length ) await actor.deleteEmbeddedDocuments("ActiveEffect", conditions);
    await activateRelease(actor, 2, { quick: true });
    await postCard(actor, { title: `${actor.name}: second phase`, whisper: gms(), body: "<p>All conditions have ended. The Release costs nothing and lasts until the end of the fight.</p>" });
  }
  catch ( error ) {
    console.error("Blades and Souls | Boss", error);
    ui.notifications.error(`${actor.name}: the second phase failed. ${error.message}`, { permanent: true });
  }
  finally { rising.delete(actor.uuid); }
}

/** Change the pictures when the Second Release begins, and change them back when it ends. */
export async function paintBoss(actor) {
  const boss = bossOf(actor);
  if ( !boss ) return;
  const released = actor.system.attributes.release.stage >= 2;
  if ( released && !boss.before && (boss.token || boss.portrait) ) {
    const tokens = tokensOf(actor);
    const before = { img: actor.img, tokens: tokens.map(t => ({ uuid: t.uuid, src: t.texture.src, ring: t.ring?.subject?.texture ?? null })) };
    await actor.update({ [`flags.${ID}.boss.before`]: before, ...(boss.portrait || boss.token ? { img: boss.portrait || boss.token } : {}) });
    if ( boss.token ) await Promise.all(tokens.map(t => paintToken(t, boss.token)));
  }
  else if ( !released && boss.before ) {
    await actor.update({ img: boss.before.img || actor.img, [`flags.${ID}.boss.before`]: null });
    for ( const old of boss.before.tokens ?? [] ) { const token = await fromUuid(old.uuid); if ( token ) await paintToken(token, old.src, old.ring); }
  }
}

export function registerBoss() {
  Hooks.on("updateActor", async (actor, changes, options) => {
    if ( options.bnsBoss ) lostFx(options.bnsBoss);
    if ( !(game.users.activeGM?.isSelf) || (actor.type !== "npc") ) return;
    const flat = foundry.utils.flattenObject(changes);
    if ( "system.attributes.release.stage" in flat ) await paintBoss(actor);
    if ( ("system.attributes.hp.value" in flat) && bossReady(actor) ) await riseBoss(actor);
    // Full Hit Points outside of a fight: ready for the next one
    const { hp, release } = actor.system.attributes;
    if ( ("system.attributes.hp.value" in flat) && bossOf(actor)?.used && !release.stage && (hp.value >= hp.max) ) await actor.update({ [`flags.${ID}.boss.used`]: false });
  });
}
