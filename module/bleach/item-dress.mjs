import { ID, raceOf } from "./state.mjs";

/** Dark dress of all item sheets and a visible button to the Soul Forge. */
export function onRenderItem(sheet) {
  const el = sheet.element;
  const item = sheet.item;
  el.classList.add("bns-sheet", "themed", "theme-dark");
  el.classList.remove("theme-light");
  const forge = item.flags?.[ID]?.forge;
  const own = item.flags?.[ID]?.race;
  el.dataset.race = forge?.kind === "sealed" ? "blade" : (own || (item.actor ? raceOf(item.actor) : "") || "soul-reaper");
  if ( !item.actor?.isOwner || !(forge || (item.type === "subrace")) || el.querySelector(".bns-open-forge") ) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "bns-open-forge";
  button.innerHTML = `<i class="fa-solid fa-fire" inert></i> ${forge?.kind === "sealed" ? "Sealed Blade" : item.type === "subrace" ? "Overlay" : "Soul Forge"}`;
  button.addEventListener("click", () => dnd5e.bleach.SoulForge.open(item));
  el.querySelector("[data-application-part=header]")?.after(button);
}
