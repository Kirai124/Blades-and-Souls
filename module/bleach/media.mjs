import * as R from "./rules.mjs";
import { activeStage, forgeOf, ID } from "./state.mjs";

/** Pictures and voice lines a player or the GM can add. */

const ICONS = { "soul-reaper": "katana", quincy: "bow", hollow: "claw", fullbringer: "object" };
/** Pictures the weapons of the compendiums start with. They are small icons and not pictures somebody has chosen. */
const DEFAULT_ART = new Set([
  "icons/commodities/treasure/broach-jewel-gold-blue.webp",
  "icons/creatures/claws/claw-curved-jagged-gray.webp",
  "icons/equipment/shield/round-wooden-boss-steel-brown.webp",
  "icons/skills/melee/maneuver-daggers-paired-orange.webp",
  "icons/sundries/gaming/playing-cards-black.webp",
  "icons/tools/fasteners/chain-steel-grey.webp",
  "icons/weapons/bows/shortbow-recurve-blue.webp",
  "icons/weapons/bows/shortbow-recurve.webp",
  "icons/weapons/crossbows/crossbow-simple-black.webp",
  "icons/weapons/daggers/dagger-glowing-white.webp",
  "icons/weapons/daggers/dagger-straight-blue.webp",
  "icons/weapons/guns/gun-topbarrel.webp",
  "icons/weapons/hammers/hammer-double-steel.webp",
  "icons/weapons/misc/whip-red-yellow.webp",
  "icons/weapons/polearms/spear-simple-engraved.webp",
  "icons/weapons/sickles/scythe-wrapped-red.webp",
  "icons/weapons/staves/staff-simple-brown.webp",
  "icons/weapons/swords/greatsword-crossguard-flanged-red.webp",
  "icons/weapons/swords/greatsword-guard-split-eyes.webp",
  "icons/weapons/swords/greatsword-guard.webp",
  "icons/weapons/swords/sword-broad-crystal-paired.webp",
  "icons/weapons/swords/sword-guard-engraved.webp",
  "icons/weapons/swords/sword-guard.webp",
  "icons/weapons/swords/sword-katana-purple.webp",
  "icons/weapons/swords/sword-katana.webp"
]);
export const isOwnPicture = src => !!src && !src.includes(`systems/${ID}/assets/icons/`) && !src.startsWith("icons/svg/") && !DEFAULT_ART.has(src);

/** Give items that still have an old placeholder the picture they have in the compendium now. Runs once per world. */
export async function refreshArt() {
  const old = `systems/${ID}/assets/icons/`;
  const art = new Map();
  for ( const pack of game.packs ) {
    if ( (pack.metadata.packageName !== ID) || (pack.documentName !== "Item") ) continue;
    for ( const e of await pack.getIndex() ) if ( e.img && !e.img.startsWith(old) ) art.set(`${e.type}.${e.name}`, e.img);
  }
  const changes = items => items.filter(i => i.img?.startsWith(old) && art.has(`${i.type}.${i.name}`))
    .map(i => ({ _id: i.id, img: art.get(`${i.type}.${i.name}`) }));
  let n = 0;
  for ( const actor of [null, ...game.actors] ) {
    const updates = changes([...(actor?.items ?? game.items)]);
    if ( !updates.length ) continue;
    if ( actor ) await actor.updateEmbeddedDocuments("Item", updates, { bnsSync: true });
    else await Item.implementation.updateDocuments(updates, { bnsSync: true });
    n += updates.length;
  }
  return n;
}

/** Let the user choose or upload a file. */
export function pickFile(type, current, callback) {
  const Picker = foundry.applications.apps.FilePicker.implementation;
  return new Picker({ type, current: current || "", callback: path => callback(path) }).render({ force: true });
}

/** Show a picture in its own window. */
export function showPicture(src, title="") {
  if ( src ) new foundry.applications.apps.ImagePopout({ src, window: { title } }).render({ force: true });
}

/** Key of the form a forged weapon has right now. */
export function pictureStage(item, actor=item.actor) {
  if ( !actor ) return "sealed";
  if ( forgeOf(item)?.kind === "sealed" ) return actor.system.attributes.release?.blade > 0 ? "blade" : "sealed";
  return R.STAGES[activeStage(actor)] || "sealed";
}

/** Picture of the current form. A Release without a picture keeps the one before it. */
export function currentPicture(item, actor=item.actor) {
  const f = forgeOf(item);
  if ( !f?.images ) return "";
  const stage = pictureStage(item, actor);
  const order = stage === "blade" ? ["sealed", "blade"] : ["sealed", ...R.STAGES.slice(1, R.STAGES.indexOf(stage) + 1)];
  return order.reduce((src, s) => f.images[s] || src, "");
}

export function defaultPicture(item) {
  const f = forgeOf(item);
  return `systems/${ID}/assets/icons/${f?.kind === "sealed" ? "sealed" : ICONS[f?.race] ?? "katana"}.svg`;
}

/** Play a voice line on this computer. Returns the sound, or null if it does not work. */
export async function playVoice(src, { volume=0.9, loop=false }={}) {
  if ( !src ) return null;
  try {
    return await foundry.audio.AudioHelper.play({ src, channel: "interface", volume, autoplay: true, loop }, false) ?? null;
  } catch ( error ) {
    console.warn("Blades and Souls | The voice line could not be played", error);
    return null;
  }
}
