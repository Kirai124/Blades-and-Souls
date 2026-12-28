import { ID, raceOf } from "./state.mjs";
import { sealInto } from "./create.mjs";
import { chooseFor, needsChoice } from "./features.mjs";

/** Dark dress of all item sheets and a visible button to the Soul Forge. */
export function onRenderItem(sheet) {
  const el = sheet.element;
  const item = sheet.item;
  el.classList.add("bns-sheet", "themed", "theme-dark");
  el.classList.remove("theme-light");
  const forge = item.flags?.[ID]?.forge;
  const own = item.flags?.[ID]?.race;
  el.dataset.race = forge?.kind === "sealed" ? "blade" : (own || (item.actor ? raceOf(item.actor) : "") || "soul-reaper");
  el.querySelectorAll(".bns-open-forge").forEach(b => b.remove());
  if ( !item.isOwner || item.pack ) return;
  const add = (icon, label, run, quiet=false) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `bns-open-forge ${quiet ? "quiet" : ""}`;
    button.innerHTML = `<i class="${icon}" inert></i> ${label}`;
    button.addEventListener("click", run);
    el.querySelector("[data-application-part=header]")?.after(button);
  };
  if ( forge || ((item.type === "subrace") && item.actor) ) {
    add("fa-solid fa-fire", forge?.kind === "sealed" ? "Shape this Sealed Blade" : item.type === "subrace" ? "Overlay" : "Soul Forge", () => dnd5e.bleach.SoulForge.open(item));
  }
  else if ( (item.type === "weapon") && game.user.isGM ) add("fa-solid fa-link", "Seal a Hollow in this weapon", () => sealInto(item), true);
  if ( needsChoice(item) ) add("fa-solid fa-hand-pointer", "Choose now", () => chooseFor(item));
}
