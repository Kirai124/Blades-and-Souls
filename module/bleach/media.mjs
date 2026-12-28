import * as R from "./rules.mjs";
import { activeStage, forgeOf, ID } from "./state.mjs";

/** Pictures and voice lines a player or the GM can add. */

const ICONS = { "soul-reaper": "katana", quincy: "bow", hollow: "claw", fullbringer: "object" };
export const isOwnPicture = src => !!src && !src.includes(`systems/${ID}/assets/icons/`) && !src.startsWith("icons/svg/");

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
export async function playVoice(src) {
  if ( !src ) return null;
  try {
    return await foundry.audio.AudioHelper.play({ src, channel: "interface", volume: 0.9, autoplay: true, loop: false }, false) ?? null;
  } catch ( error ) {
    console.warn("Blades and Souls | The voice line could not be played", error);
    return null;
  }
}
