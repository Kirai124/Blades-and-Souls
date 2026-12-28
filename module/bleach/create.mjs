import * as R from "./rules.mjs";
import { DATA, FORGE, forgeOf, ID, RACES } from "./state.mjs";
import { ask, esc } from "./chat.mjs";
import { SoulForge } from "./soul-forge.mjs";

const KINDS = [["sealed", "Sealed Blade (a Hollow inside)"], ...Object.entries(RACES).map(([id, r]) => [id, `Spirit Weapon: ${r.label}`])];

/** Make an own Sealed Blade or Spirit Weapon, as an item of the world or directly on a sheet. */
export async function createWeapon({ actor=null, kind="sealed", folder=null }={}) {
  const pick = await ask({
    title: "New blade", icon: "fa-solid fa-khanda",
    content: `<label class="wide">Name<input type="text" name="name" placeholder="What do people call it?"></label>
      <div class="grid2"><label>Kind<select name="kind">${KINDS.map(([k, l]) => `<option value="${k}" ${k === kind ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label>Form<select name="form"><option value="">As usual</option>${FORGE.forms.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join("")}</select></label>
      <label>Blade Tier (Sealed Blade)<input type="number" name="tier" value="1" min="1" max="7"></label></div>
      <p class="hint">Afterwards the window opens where you choose Aspect, Effects, Flaws, will, picture and voice.</p>`,
    buttons: [{ action: "ok", label: "Create", icon: "fa-solid fa-plus" }]
  });
  if ( !pick ) return;
  const sealed = pick.kind === "sealed";
  const docs = await game.packs.get(`${ID}.${sealed ? "sealed-blades" : "equipment"}`).getDocuments();
  const base = docs.find(d => sealed ? d.system.identifier === "empty-blade" : (forgeOf(d)?.kind === "spirit") && (forgeOf(d).race === pick.kind));
  if ( !base ) return;
  const data = game.items.fromCompendium(base);
  data.name = pick.name?.trim() || (sealed ? "Nameless Sealed Blade" : base.name);
  data.system.identifier = data.name.slugify?.({ strict: true }) || "own-blade";
  const forge = data.flags[ID].forge;
  if ( pick.form ) forge.form = pick.form;
  if ( sealed ) { forge.bladeTier = Math.clamp(pick.tier || 1, 1, 7); forge.auto = true; data.system.description = { value: bladeText(forge) }; }
  if ( folder ) data.folder = folder;
  const item = actor ? (await actor.createEmbeddedDocuments("Item", [data]))?.[0] : await Item.implementation.create(data);
  if ( item ) SoulForge.open(item);
  return item;
}

/** Turn an existing weapon into a Sealed Blade. */
export async function sealInto(item) {
  const form = FORGE.forms.find(f => item.name.toLowerCase().includes(f.name.toLowerCase()))?.id ?? "katana";
  const forge = { kind: "sealed", race: "", form, bladeTier: 1, loyalty: 1, hunger: 0, images: { sealed: item.img } };
  await item.update({ [`flags.${ID}.forge`]: forge });
  return SoulForge.open(item);
}

/** The description of a self-made blade follows what was chosen in the window. */
export function bladeText(f) {
  const line = (label, text) => text ? `<p><strong>${label}:</strong> ${text}</p>` : "";
  const names = (list, map) => (list ?? []).map(id => map.get(id)?.name).filter(Boolean).map(esc).join(", ");
  const tier = Math.clamp(f.bladeTier ?? 1, 1, 7);
  const aspect = f.aspect === "custom" ? f.custom?.name : DATA.aspects.get(f.aspect)?.name;
  return `<p><em>Tier ${tier} ${esc(DATA.forms.get(f.form)?.name ?? "blade")}${aspect ? `, Aspect ${esc(aspect)}` : ""}, Command DC ${R.BLADE_DC[tier] + (f.asleep ? 2 : 0)}</em></p>
    ${line("The Hollow", [f.hollowName, f.humanName && `once ${f.humanName}`].filter(Boolean).map(esc).join(", "))}${line("Character", esc(f.character ?? ""))}
    ${line("Wish", esc(f.wish ?? ""))}${line("Never", esc(f.never ?? ""))}${line("Effects", names(f.effects?.blade, DATA.effects))}
    ${line("Flaws", names(f.flaws?.blade, DATA.flaws))}${line("Evolutions", names(f.evolutions, DATA.evolutions))}`;
}
