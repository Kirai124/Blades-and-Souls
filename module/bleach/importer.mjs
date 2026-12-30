import { syncWeapons } from "./forge-sync.mjs";
import { esc } from "./chat.mjs";

/**
 * Import of finished characters from a JSON file.
 * The import of Foundry writes everything in one step, and one problem stops all of it without a message. Here the
 * character is built piece by piece in the same way as by hand, and everything that did not work is listed at the end.
 */

const TYPES = ["character", "npc"];
const clone = data => foundry.utils.deepClone(data);
const reason = error => String(error?.message ?? error).split("\n").map(l => l.trim()).filter(Boolean).slice(0, 4).join(" ");

/** Read the file. Throws an error with a readable text. */
export function readHero(json) {
  let data;
  try { data = typeof json === "string" ? JSON.parse(json.replace(/^\uFEFF/, "")) : clone(json); }
  catch { throw new Error("This file is not a valid JSON file. Download it again."); }
  if ( !data || !TYPES.includes(data.type) || !data.system ) throw new Error("This file does not contain a character or an NPC.");
  return data;
}

/** A file can say in which folder its character belongs. It is only used if this folder exists already. */
function folderOf(data) {
  const own = data.flags?.["blades-and-souls"];
  const wish = String(own?.folder ?? "").trim().toLowerCase();
  if ( own ) delete own.folder;
  if ( !wish ) return null;
  const folders = Array.from(game.folders ?? []).filter(f => f.type === "Actor");
  const name = f => f.name.trim().toLowerCase();
  return (folders.find(f => name(f) === wish) ?? folders.find(f => name(f).split(/[^\p{L}\p{N}]+/u).join(" ").includes(wish) && !/\d$/.test(wish)))?.id ?? null;
}

/** Try the whole package first. If something in it is broken, only the broken parts are left out. */
async function addItems(actor, items, problems) {
  const options = { keepId: true, render: false, bnsImport: true };
  const missing = () => items.filter(i => !actor.items.get(i._id));
  // The items the others refer to come first
  const order = ["race", "background", "class", "subclass", "subrace"];
  const rank = i => order.includes(i.type) ? order.indexOf(i.type) : order.length;
  items.sort((a, b) => rank(a) - rank(b));
  try { await actor.createEmbeddedDocuments("Item", clone(items), options); }
  catch ( error ) { console.warn("Blades and Souls | Import: the package was refused, trying each item", error); }
  for ( const item of missing() ) {
    try {
      await actor.createEmbeddedDocuments("Item", [clone(item)], options);
      if ( !actor.items.get(item._id) ) throw new Error("Foundry refused this item.");
    } catch ( error ) {
      console.error(`Blades and Souls | Import: ${item.name}`, error, item);
      problems.push(`${item.name}: ${reason(error)}`);
    }
  }
}

/** Write the values. If the whole block is refused, every part is tried on its own. */
async function addValues(actor, key, value, problems, depth=0) {
  try { await actor.update({ [key]: clone(value) }, { render: false, bnsImport: true }); }
  catch ( error ) {
    if ( (depth < 3) && (foundry.utils.getType(value) === "Object") ) {
      for ( const [k, v] of Object.entries(value) ) await addValues(actor, `${key}.${k}`, v, problems, depth + 1);
      return;
    }
    console.error(`Blades and Souls | Import: ${key}`, error, value);
    problems.push(`${key}: ${reason(error)}`);
  }
}

/**
 * Build a character from a file.
 * @param {string|object} json      The content of the file.
 * @param {object} [options]
 * @param {Actor} [options.actor]   Fill this actor. Its old items are replaced. Without it, a new one is created.
 * @returns {Promise<{actor: Actor, count: number, problems: string[]}>}
 */
export async function importHero(json, { actor=null }={}) {
  const data = readHero(json);
  if ( actor && (actor.type !== data.type) ) throw new Error(`The file contains a ${data.type}, but this actor is a ${actor.type}.`);
  const problems = [];
  const folder = folderOf(data);
  const items = data.items ?? [];
  for ( const i of items ) delete i.folder;

  if ( actor ) {
    const old = collection => Array.from(actor[collection] ?? []).map(d => d.id);
    if ( old("items").length ) await actor.deleteEmbeddedDocuments("Item", old("items"), { render: false, bnsImport: true });
    if ( old("effects").length ) await actor.deleteEmbeddedDocuments("ActiveEffect", old("effects"), { render: false });
    await actor.update({ name: data.name }, { render: false });
  }
  else actor = await Actor.implementation.create({ name: data.name, type: data.type, ...(folder ? { folder } : {}) }, { renderSheet: false });
  if ( !actor ) throw new Error("Foundry did not create the actor. Are you allowed to create actors?");

  // The scores first, so that everything after this is calculated with them. What refers to an item comes after the items.
  const system = clone(data.system);
  const values = { hp: system.attributes?.hp, details: system.details };
  if ( system.attributes ) delete system.attributes.hp;
  delete system.details;
  await addValues(actor, "system", system, problems);
  if ( data.flags ) await addValues(actor, "flags", data.flags, problems);
  if ( data.img ) await addValues(actor, "img", data.img, problems);
  if ( data.prototypeToken ) await addValues(actor, "prototypeToken", data.prototypeToken, problems);
  await addItems(actor, items, problems);
  if ( data.effects?.length ) {
    try { await actor.createEmbeddedDocuments("ActiveEffect", clone(data.effects), { keepId: true, render: false }); }
    catch ( error ) { problems.push(`Effects: ${reason(error)}`); }
  }
  if ( values.details ) await addValues(actor, "system.details", values.details, problems);
  if ( values.hp ) await addValues(actor, "system.attributes.hp", values.hp, problems);
  // Items can fill the resources on their own when they arrive. The numbers of the file count.
  const resources = {};
  for ( const k of ["reiryoku", "stamina", "resolve"] ) {
    const v = data.system.attributes?.[k]?.value;
    if ( Number.isFinite(v) ) resources[`system.attributes.${k}.value`] = v;
  }
  if ( Object.keys(resources).length ) await actor.update(resources, { render: false });
  try { await syncWeapons(actor); } catch ( error ) { problems.push(`Weapon: ${reason(error)}`); }

  actor.render?.(false);
  ui.actors?.render?.();
  return { actor, count: items.filter(i => actor.items.get(i._id)).length, total: items.length, problems };
}

/** Import and tell the user what happened. */
export async function importWithReport(json, { actor=null, file="" }={}) {
  let result;
  try { result = await importHero(json, { actor }); }
  catch ( error ) {
    console.error("Blades and Souls | Import", error);
    ui.notifications.error(`Import${file ? ` of ${file}` : ""}: ${reason(error)}`, { permanent: true });
    return null;
  }
  const { count, total, problems } = result;
  if ( !problems.length ) ui.notifications.info(`${result.actor.name} is ready: ${count} of ${total} items imported.`);
  else {
    ui.notifications.warn(`${result.actor.name}: ${count} of ${total} items imported, ${problems.length} problems.`, { permanent: true });
    foundry.applications.api.DialogV2.prompt({
      window: { title: `Import: ${result.actor.name}` }, rejectClose: false,
      content: `<p>${count} of ${total} items arrived. This did not work:</p><ul>${problems.slice(0, 20).map(p => `<li>${esc(p)}</li>`).join("")}</ul>`,
      ok: { label: "Okay" }
    });
  }
  return result;
}

/** Choose one or more files and create a new character from each of them. */
export function openImport() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json,text/plain";
  input.multiple = true;
  input.addEventListener("change", async () => {
    let last = null;
    for ( const file of input.files ) {
      ui.notifications.info(`Importing ${file.name} ...`);
      last = (await importWithReport(await file.text(), { file: file.name })) ?? last;
    }
    last?.actor.sheet?.render({ force: true });
  });
  input.click();
}

/** A button above the list of actors. */
export function addImportButton(app, element) {
  const html = element instanceof HTMLElement ? element : element?.[0];
  const actions = html?.querySelector(".header-actions");
  if ( !actions || actions.querySelector(".bns-import") || !Actor.implementation.canUserCreate(game.user) ) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "bns-import";
  button.innerHTML = '<i class="fa-solid fa-file-import" inert></i> <span>Import character</span>';
  button.addEventListener("click", () => openImport());
  actions.append(button);
}
