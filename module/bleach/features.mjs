import * as R from "./rules.mjs";
import {
  choiceOf, countFeature, DATA, findForge, FORGE, forgeOf, hasFeature, ID, RACES, RAISES, raceOf, sleepingSoul
} from "./state.mjs";
import { ask, esc, postCard, postDamage, warn } from "./chat.mjs";
import { finishBoon } from "./training.mjs";
import { editStar, gain } from "./workflows.mjs";
import { SoulForge } from "./soul-forge.mjs";

/**
 * Features that need a choice, limited uses, and everything a Training Boon turns into.
 * Numbers that are always active live in state.mjs (collectBonuses, applyFeatureScores).
 */

const plain = html => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const abilityName = id => CONFIG.DND5E.abilities[id]?.label ?? id;
const tierOf = actor => actor.system.attributes.tier?.base ?? 0;
const docsOf = async pack => (await game.packs.get(`${ID}.${pack}`)?.getDocuments()) ?? [];

/* -------------------------------------------- */
/*  Lists to choose from                        */
/* -------------------------------------------- */

/** A list with search. Returns the chosen values, or null. */
export async function pickList({ title, options, count=1, note="", icon="fa-solid fa-hand-pointer", button="Choose", width=560 }) {
  if ( !options.length ) { warn(`${title}: nothing to choose from.`); return null; }
  let last = "";
  const type = count > 1 ? "checkbox" : "radio";
  const rows = options.map((o, i) => {
    const head = o.group && (o.group !== last) ? `<h4>${esc(last = o.group)}</h4>` : "";
    const name = count > 1 ? `pick:${o.value}` : "pick";
    return `${head}<label class="option" data-find="${esc(`${o.label} ${o.sub ?? ""} ${o.text ?? ""}`.toLowerCase())}">
      <input type="${type}" name="${esc(name)}" value="${esc(o.value)}" ${(count === 1) && !i ? "checked" : ""}><span><b>${esc(o.label)}</b>${o.sub ? ` <em>${esc(o.sub)}</em>` : ""}${o.text ? `<small>${esc(o.text)}</small>` : ""}</span></label>`;
  }).join("");
  const pick = await ask({
    title, icon, width,
    content: `${note ? `<p class="lead">${esc(note)}</p>` : ""}${options.length > 8 ? '<input type="search" class="bns-find" placeholder="Search">' : ""}<div class="bns-list">${rows}</div>`,
    buttons: [{ action: "ok", label: button, icon: "fa-solid fa-check" }],
    onReady: el => {
      el.querySelector(".bns-find")?.addEventListener("input", event => {
        const q = event.target.value.toLowerCase();
        el.querySelectorAll(".bns-list .option").forEach(row => { row.hidden = !!q && !row.dataset.find.includes(q); });
      });
      if ( count > 1 ) el.querySelector(".bns-list")?.addEventListener("change", event => {
        if ( el.querySelectorAll(".bns-list input:checked").length > count ) event.target.checked = false;
      });
    }
  });
  if ( !pick ) return null;
  if ( count === 1 ) return pick.pick ? [pick.pick] : null;
  const chosen = Object.entries(pick).filter(([k, v]) => k.startsWith("pick:") && v).map(([k]) => k.slice(5));
  if ( chosen.length < Math.min(count, options.length) ) { warn(`Choose ${Math.min(count, options.length)}.`); return null; }
  return chosen.slice(0, count);
}

async function pickDoc(docs, config) {
  const [id] = (await pickList({ ...config, options: docs.map(d => ({ value: d.id, label: d.name, sub: config.sub?.(d) ?? "", text: plain(d.system.description?.value).slice(0, 420), group: config.group?.(d) ?? "" })) })) ?? [];
  return docs.find(d => d.id === id) ?? null;
}
async function addDoc(actor, doc, flags={}) {
  const data = game.items.fromCompendium(doc);
  foundry.utils.mergeObject(data, { flags: { [ID]: flags } });
  return (await actor.createEmbeddedDocuments("Item", [data]))?.[0];
}

/* -------------------------------------------- */
/*  Feats                                       */
/* -------------------------------------------- */

/** Requirements of a Feat the actor does not meet. */
export function missingFor(actor, item) {
  const text = String(item.system.requirements ?? "");
  const race = raceOf(actor);
  const soul = sleepingSoul(actor);
  const tier = tierOf(actor);
  const races = [race, soul?.system.parentRace].filter(Boolean);
  return text.split(",").map(t => t.trim()).filter(Boolean).filter(need => {
    const named = Object.entries(RACES).find(([, r]) => (r.label === need) || (need === "Fullbringer" && r.label.includes("Fullbringer")));
    if ( named ) return !races.includes(named[0]);
    const n = need.match(/^Tier (\d)/)?.[1];
    if ( n ) return tier < Number(n);
    if ( need === "First Release" ) return tier < R.STAGE_NEEDS.first.tier;
    if ( need === "Second Release" ) return tier < R.STAGE_NEEDS.second.tier;
    if ( need === "Final Release" ) return tier < R.STAGE_NEEDS.final.tier;
    if ( need === "Hybrid" ) return !soul;
    if ( need === "Overlay" ) return !soul?.system.awakened;
    if ( need === "A Sealed Blade" ) return !findForge(actor, "sealed");
    if ( need === "Blut" ) return !hasFeature(actor, "quincy-evolution-3");
    if ( need === "two Kido" ) return actor.items.filter(i => (i.type === "technique") && ["hado", "bakudo", "healing"].includes(i.system.list)).length < 2;
    if ( need.startsWith("A Flaw worth") ) return !flawOptions(actor).length;
    if ( need === "Given by the GM" ) return !game.user.isGM;
    return false;
  });
}

const TWICE = { "another-mutation": 2, "third-art": 4 };
/** Choose a Feat the character can take right now. */
export async function pickFeat(actor, { title="Choose a Feat" }={}) {
  const groups = { general: "General Feats", racial: "Racial Feats", release: "Release Feats" };
  const order = Object.keys(groups);
  const docs = (await docsOf("feats")).filter(d => order.includes(d.getFlag(ID, "category")) && !missingFor(actor, d).length
    && (countFeature(actor, d.system.identifier) < (TWICE[d.system.identifier] ?? 1)))
    .sort((a, b) => (order.indexOf(a.getFlag(ID, "category")) - order.indexOf(b.getFlag(ID, "category"))) || a.name.localeCompare(b.name));
  return pickDoc(docs, { title, icon: "fa-solid fa-star", note: "You only see Feats whose requirements you meet.", sub: d => d.system.requirements, group: d => groups[d.getFlag(ID, "category")] });
}

/* -------------------------------------------- */
/*  Choices                                     */
/* -------------------------------------------- */

const abilityOptions = (actor, ids) => ids.map(id => ({ value: id, label: abilityName(id), sub: `${actor.system.abilities[id]?.value ?? 10} of at most ${actor.system.abilities[id]?.max ?? 20}` }));
const one = async config => (await pickList(config))?.[0];
const skillOptions = (actor, test) => Object.entries(CONFIG.DND5E.skills).filter(([k]) => test(actor.system.skills?.[k]?.value ?? 0)).map(([k, s]) => ({ value: k, label: s.label, group: "Skills" }));
const toolName = k => dnd5e.documents.Trait.keyLabel(k, { trait: "tool" }) ?? k;
const toolOptions = actor => Object.keys(CONFIG.DND5E.tools).filter(k => !(actor.system.tools?.[k]?.value >= 1)).map(k => ({ value: `tool:${k}`, label: toolName(k), group: "Tools" }));
function flawOptions(actor) {
  const forge = forgeOf(findForge(actor, "spirit"));
  return ["first", "second", "final"].flatMap(stage => (forge?.flaws?.[stage] ?? []).map(id => DATA.flaws.get(id)).filter(f => f?.points === 1)
    .map(f => ({ value: `${stage}:${f.id}`, label: f.name, sub: RACES[raceOf(actor)]?.releases[stage] ?? stage, text: plain(f.text) })));
}

/** One dialog per feature. They return what is saved, `{ done }` for work that is finished, or null. */
const CHOICES = {
  async "weapon-devotion"(item, actor) {
    const now = forgeOf(findForge(actor, "spirit"))?.form;
    const forms = [...FORGE.forms].sort((a, b) => (b.id === now) - (a.id === now));
    const form = await one({ title: item.name, note: "+1 to attack rolls with this form, and once per turn you can roll the damage again.", options: forms.map(f => ({ value: f.id, label: f.name, sub: `${f.damage}${f.id === now ? " · your weapon" : ""}` })) });
    return form && { form, label: DATA.forms.get(form).name };
  },
  async specialist(item) {
    const list = await one({ title: item.name, note: "+1 to attack rolls and to the DC of its Techniques, +2 from Tier 5 on.", options: Object.entries(CONFIG.DND5E.techniqueLists).map(([value, l]) => ({ value, label: l.label })) });
    return list && { list, label: CONFIG.DND5E.techniqueLists[list].label };
  },
  async "jack-of-all-trades"(item, actor) {
    const picks = await pickList({ title: `${item.name}: three skills or tools`, count: 3, options: [...skillOptions(actor, v => v < 1), ...toolOptions(actor)] });
    if ( !picks ) return null;
    const skills = picks.filter(p => !p.startsWith("tool:"));
    const known = [...new Set([...Object.keys(CONFIG.DND5E.skills).filter(k => actor.system.skills?.[k]?.value >= 1), ...skills])].filter(k => (actor.system.skills?.[k]?.value ?? 0) < 2);
    const expertise = await one({ title: `${item.name}: double proficiency`, options: known.map(k => ({ value: k, label: CONFIG.DND5E.skills[k].label })) });
    if ( !expertise ) return null;
    const tools = picks.filter(p => p.startsWith("tool:")).map(p => p.slice(5));
    if ( tools.length ) await actor.update(Object.fromEntries(tools.map(t => [`system.tools.${t}`, { value: 1 }])));
    return { skills, tools, expertise, label: `${CONFIG.DND5E.skills[expertise].label} ×2` };
  },
  async "color-of-the-cero"(item, actor) {
    const shapes = ["60-foot cone", "Ball, 20 feet, within 120 feet", "Line of 200 feet"];
    const shape = await one({ title: item.name, options: shapes.map(s => ({ value: s, label: s })) });
    if ( !shape ) return null;
    const forge = forgeOf(findForge(actor, "spirit"));
    const aspect = forge?.aspect === "custom" ? forge.custom?.type : DATA.aspects.get(forge?.aspect)?.type;
    const own = aspect && await foundry.applications.api.DialogV2.confirm({ window: { title: item.name }, content: `<p>Should your Cero deal the damage of your Aspect (${esc(CONFIG.DND5E.damageTypes[aspect]?.label ?? aspect)})?</p>`, rejectClose: false });
    return { shape, type: own ? aspect : "", label: shape };
  },
  async "even-while-it-sleeps"(item, actor) {
    const weapon = findForge(actor, "spirit");
    const minor = (forgeOf(weapon)?.effects?.first ?? []).map(id => DATA.effects.get(id)).filter(e => e?.size === "minor");
    if ( !minor.length ) { warn("Choose a Minor Effect for your First Release in the Soul Forge first."); return null; }
    const id = await one({ title: item.name, note: "This Effect also works while your weapon is sealed.", options: minor.map(e => ({ value: e.id, label: e.name, text: plain(e.text) })) });
    if ( !id ) return null;
    await weapon.update({ [`flags.${ID}.forge.always`]: id });
    return { effect: id, label: DATA.effects.get(id).name };
  },
  async "no-more-weakness"(item, actor) {
    const pick = await one({ title: item.name, note: "The Flaw is gone, but its Soul Point stays.", options: flawOptions(actor) });
    if ( !pick ) return null;
    const [stage, flaw] = pick.split(":");
    return { stage, flaw, label: DATA.flaws.get(flaw).name };
  },
  async "second-despair"(item, actor) {
    const now = forgeOf(findForge(actor, "spirit"))?.despair;
    const despair = await one({ title: item.name, options: FORGE.despairs.filter(d => d.id !== now).map(d => ({ value: d.id, label: d.name, text: plain(d.text) })) });
    return despair && { despair, label: DATA.despairs.get(despair).name };
  },
  async "second-kind"(item, actor) {
    const weapon = findForge(actor, "spirit");
    const kinds = forgeOf(weapon)?.kinds ?? [];
    const kind = await one({ title: item.name, options: FORGE.fullbringKinds.filter(k => !kinds.includes(k.id)).map(k => ({ value: k.id, label: k.name, text: plain(k.text) })) });
    if ( !kind || !weapon ) return null;
    await weapon.update({ [`flags.${ID}.forge.kinds`]: [...kinds, kind] });
    return { kind, label: DATA.fullbringKinds.get(kind).name };
  },
  "third-art": (item, actor) => grantFeature(item, actor, { categories: ["art"], repeat: true }),
  "another-mutation": (item, actor) => grantFeature(item, actor, { categories: ["mutation"] }),
  "two-bloodlines": (item, actor) => grantFeature(item, actor, {
    categories: ["evolution"], test: d => [raceOf(actor), sleepingSoul(actor)?.system.parentRace].includes(d.getFlag(ID, "race")) && (d.getFlag(ID, "tier") < tierOf(actor))
  }),
  async "beyond-the-scale"(item, actor) {
    const abilities = await pickList({ title: `${item.name}: raise two scores by 2`, count: 2, options: abilityOptions(actor, Object.keys(CONFIG.DND5E.abilities)) });
    return abilities && { abilities, label: abilities.map(abilityName).join(", ") };
  },

  // Training Boons: when they are used up, they leave the sheet and stay in the training log.
  async "boon-talent"(item, actor) {
    const feat = await pickFeat(actor, { title: "Training Boon: choose a Feat" });
    if ( !feat ) return null;
    await addDoc(actor, feat, { boon: true });
    return { done: feat.name };
  },
  async "boon-growth"(item, actor) {
    const how = await one({ title: "Training Boon: Growth", options: [{ value: "2", label: "One ability score by 2" }, { value: "1", label: "Two ability scores by 1" }] });
    if ( !how ) return null;
    const ids = Object.keys(CONFIG.DND5E.abilities).filter(k => actor.system.abilities[k] && (actor.system.abilities[k].value < actor.system.abilities[k].max));
    const picks = await pickList({ title: "Training Boon: Growth", count: how === "2" ? 1 : 2, options: abilityOptions(actor, ids) });
    if ( !picks ) return null;
    const amount = Number(how);
    await actor.update(Object.fromEntries(picks.map(k => {
      const room = actor.system.abilities[k].max - actor.system.abilities[k].value;
      return [`system.abilities.${k}.value`, actor.system._source.abilities[k].value + Math.min(amount, room)];
    })));
    return { done: picks.map(k => `${abilityName(k)} +${amount}`).join(", ") };
  },
  "boon-technique": (item, actor) => boonTechnique(actor, 0),
  "boon-ahead-of-time": (item, actor) => boonTechnique(actor, 1),
  async "boon-mastery"(item, actor) {
    const list = actor.items.filter(i => (i.type === "technique") && (i.system.stars.length < 3)).sort((a, b) => a.name.localeCompare(b.name));
    const id = await one({ title: "Training Boon: Mastery", note: "This Technique gains one star.", options: list.map(t => ({ value: t.id, label: t.name, sub: `Rank ${t.system.rank} ${"★".repeat(t.system.stars.length)}` })) });
    const technique = id && actor.items.get(id);
    if ( !technique ) return null;
    const before = technique.system.stars.length;
    await editStar(technique, before);
    return actor.items.get(id).system.stars.length > before ? { done: `${technique.name} ${"★".repeat(before + 1)}` } : null;
  },
  async "boon-knowledge"(item, actor) {
    const languages = CONFIG.DND5E.languages ?? {};
    const flat = Object.entries(languages).flatMap(([k, v]) => v?.children ? Object.entries(v.children) : [[k, v]]).map(([k, v]) => [k, typeof v === "string" ? v : v?.label ?? k]);
    const known = actor.system.traits?.languages?.value ?? new Set();
    const pick = await one({ title: "Training Boon: Knowledge", options: [
      ...skillOptions(actor, v => v < 1), ...toolOptions(actor), ...flat.filter(([k]) => !known.has(k)).map(([k, label]) => ({ value: `lang:${k}`, label, group: "Languages" }))
    ] });
    if ( !pick ) return null;
    const [kind, id] = pick.includes(":") ? pick.split(":") : ["skill", pick];
    if ( kind === "skill" ) { await actor.update({ [`system.skills.${id}.value`]: 1 }); return { done: CONFIG.DND5E.skills[id].label }; }
    if ( kind === "tool" ) { await actor.update({ [`system.tools.${id}`]: { value: 1 } }); return { done: toolName(id) }; }
    await actor.update({ "system.traits.languages.value": [...known, id] });
    return { done: flat.find(([k]) => k === id)?.[1] ?? id };
  },
  async "boon-new-shape"(item, actor) {
    const weapon = findForge(actor, "spirit");
    if ( weapon ) SoulForge.open(weapon);
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Training Boon: New Shape" }, content: "<p>Exchange up to two Effects in the Soul Forge. Are you done?</p>", rejectClose: false, modal: false });
    return ok ? { done: "Effects exchanged" } : null;
  },
  async "boon-bond"(item, actor) {
    const blade = findForge(actor, "sealed");
    if ( !blade ) { warn(game.i18n.localize("BNS.NoSealedBlade")); return null; }
    const f = forgeOf(blade);
    const marks = (f.loyaltyMarks ?? 0) + 1;
    const up = (marks >= 3) && ((f.loyalty ?? 0) < 5);
    await blade.update({ [`flags.${ID}.forge.loyaltyMarks`]: up ? 0 : Math.min(3, marks), ...(up ? { [`flags.${ID}.forge.loyalty`]: (f.loyalty ?? 0) + 1 } : {}) });
    return { done: `${blade.name}: ${up ? "Loyalty +1" : "Loyalty Mark"}` };
  },
  async "boon-third-eye"(item, actor) {
    const known = new Set(actor.items.map(i => i.flags?.[ID]?.category));
    const categories = ["swordForm", "shaping", "calledShot", "mixture", "mutation"].filter(c => known.has(c));
    if ( raceOf(actor) === "quincy" ) {
      const weapon = findForge(actor, "spirit");
      const heads = forgeOf(weapon)?.arrowheads ?? [];
      const arrow = await foundry.applications.api.DialogV2.confirm({ window: { title: "Training Boon: Third Eye" }, content: "<p>Do you want a new Arrowhead? With No, you choose an option of your class.</p>", rejectClose: false });
      if ( arrow && weapon ) {
        const id = await one({ title: "Arrowhead", options: FORGE.arrowheads.filter(a => !heads.includes(a.id)).map(a => ({ value: a.id, label: a.name, text: plain(a.text) })) });
        if ( !id ) return null;
        await weapon.update({ [`flags.${ID}.forge.arrowheads`]: [...heads, id] });
        return { done: DATA.arrowheads.get(id).name };
      }
    }
    if ( !categories.length ) { warn("Your class and race have no options to choose from."); return null; }
    const result = await grantFeature(item, actor, { categories });
    return result && { done: result.label };
  }
};
for ( const [id, list] of Object.entries(RAISES) ) if ( list.length > 1 ) CHOICES[id] = async (item, actor) => {
  const ability = await one({ title: item.name, note: "Raise one of these scores by 1.", options: abilityOptions(actor, list) });
  return ability && { ability, label: `${abilityName(ability)} +1` };
};

const GROUPS = { art: "The Four Arts", mutation: "Mutations", evolution: "Evolutions", swordForm: "Sword Forms", shaping: "Shapings", calledShot: "Called Shots", mixture: "Mixtures" };
/** Choose a feature from the compendium and add it to the sheet. */
async function grantFeature(item, actor, { categories, test=() => true, repeat=false }) {
  const docs = (await docsOf("features")).filter(d => categories.includes(d.getFlag(ID, "category")) && test(d) && (repeat || !countFeature(actor, d.system.identifier)))
    .sort((a, b) => (categories.indexOf(a.getFlag(ID, "category")) - categories.indexOf(b.getFlag(ID, "category"))) || a.name.localeCompare(b.name));
  const doc = await pickDoc(docs, { title: item.name, group: d => GROUPS[d.getFlag(ID, "category")] });
  if ( !doc ) return null;
  await addDoc(actor, doc);
  return { feature: doc.system.identifier, label: doc.name };
}

/** Techniques from Boons do not count against the normal number. */
async function boonTechnique(actor, higher) {
  const rank = Math.min(6, R.highestRank(tierOf(actor)) + higher);
  const names = CONFIG.DND5E.techniqueLists;
  const order = Object.keys(names);
  const docs = (await docsOf("techniques")).filter(d => (higher ? d.system.rank === rank : d.system.rank <= rank) && !countFeature(actor, d.system.identifier))
    .sort((a, b) => (order.indexOf(a.system.list) - order.indexOf(b.system.list)) || (a.system.rank - b.system.rank) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const doc = await pickDoc(docs, {
    title: `Training Boon: ${higher ? "Ahead of Time" : "Technique"}`, sub: d => `Rank ${d.system.rank}`, group: d => names[d.system.list]?.label,
    note: higher ? `A Technique of Rank ${rank}. You can cast it once per long rest.` : "You learn one Technique. From another list you need a teacher."
  });
  if ( !doc ) return null;
  await addDoc(actor, doc, { boon: true, ...(higher ? { early: "once" } : {}) });
  return { done: doc.name };
}

/** Does this item still wait for a decision? */
export function needsChoice(item) {
  return !!item?.actor && (item.type === "feat") && !!CHOICES[item.system.identifier] && !choiceOf(item).done;
}
export function openChoices(actor) { return Array.from(actor?.items ?? []).filter(needsChoice); }

export async function chooseFor(item) {
  const actor = item?.actor;
  if ( !actor?.isOwner || !needsChoice(item) || !actor.items.get(item.id) ) return;
  const result = await CHOICES[item.system.identifier](item, actor);
  if ( !result ) return;
  if ( result.done ) {
    const name = item.name.replace(/^Boon: /, "");
    await finishBoon(actor, name, result.done);
    await item.delete();
    return postCard(actor, { title: `Training Boon: ${name}`, chips: [result.done], icon: item.img });
  }
  const base = item.name.replace(/ \(.*\)$/, "");
  await item.update({ name: result.label ? `${base} (${result.label})` : base, [`flags.${ID}.choice`]: { ...result, done: true } });
  return postCard(actor, { title: base, item, chips: [result.label] });
}

// Several features can arrive at once after a level up. Their questions wait in line.
let line = Promise.resolve();
export function queueChoice(item) {
  if ( !needsChoice(item) ) return;
  line = line.then(() => chooseFor(item)).catch(error => console.error("Blades and Souls | Choice", error));
}

/* -------------------------------------------- */
/*  Limited uses                                */
/* -------------------------------------------- */

const WORDS = { once: 1, twice: 2, "three times": 3 };
/** How often a feature can be used, from its own counter or from its text. */
export function limitOf(item) {
  const uses = item.system.uses;
  if ( Number(uses?.max) > 0 ) return { max: Number(uses.max), spent: uses.spent ?? 0, stored: true };
  const text = plain(item.system.description?.value).toLowerCase();
  const prof = text.match(/equal to your proficiency bonus per (short|long) rest/);
  if ( prof ) return { max: item.actor?.system.attributes.prof ?? 2, formula: "@prof", spent: 0, period: prof[1] === "short" ? "sr" : "lr" };
  const m = text.match(/\b(once|twice|three times) per (short|long) rest/);
  return m ? { max: WORDS[m[1]], spent: 0, period: m[2] === "short" ? "sr" : "lr" } : null;
}
export async function spendUse(item) {
  const limit = limitOf(item);
  if ( !limit ) return "";
  if ( limit.spent >= limit.max ) { warn(`${item.name}: no uses left until you rest.`); return null; }
  await item.update(limit.stored ? { "system.uses.spent": limit.spent + 1 }
    : { "system.uses": { max: limit.formula ?? String(limit.max), spent: 1, recovery: [{ period: limit.period, type: "recoverAll" }] } });
  return `${limit.max - limit.spent - 1} of ${limit.max} left`;
}

/** Pay the counter of a class: Sword Forms cost Edge, Shapings cost points. */
export async function spendPool(actor, amount) {
  const pool = actor.system.attributes.soul?.poolData;
  if ( !pool ) return true;
  if ( pool.value < amount ) { warn(`${actor.name}: not enough ${pool.label} (${pool.value} of ${amount}).`); return false; }
  await actor.update({ "system.attributes.soul.pool": pool.value - amount });
  return true;
}
export const poolCost = item => Number(item.name.match(/\((\d+) (?:Edge|Points?)\)/)?.[1] ?? 0);

/** The features of Blades and Souls that go through this workflow. */
export const isOwnFeature = item => (item.type === "feat") && !!item.flags?.[ID]?.category;

export async function useFeature(item, { critical=false }={}) {
  const actor = item.actor;
  if ( needsChoice(item) ) return chooseFor(item);
  if ( item.system.identifier === "all-in" ) return toggleAllIn(actor, item);
  const cost = poolCost(item);
  const left = await spendUse(item);
  if ( left === null ) return;
  if ( cost && !(await spendPool(actor, cost)) ) return;
  const chips = [cost ? `${cost} ${actor.system.attributes.soul?.poolData?.label ?? ""}` : "", left];
  const level = actor.system.details.level ?? 0;
  const hp = actor.system.attributes.hp;
  switch ( item.system.identifier ) {
    case "one-more-round": case "brawler-refuse-to-fall": {
      const value = item.system.identifier === "one-more-round" ? 2 * level : Math.floor(hp.max / 4);
      await actor.update({ "system.attributes.hp.value": Math.max(hp.value, value) });
      chips.push(`${value} HP`);
      break;
    }
    case "perk-athlete-one-more-lap": chips.push(`+${await gain(actor, "stamina", 2)} Stamina`); break;
    case "hollow-devour": {
      const target = Array.from(game.user.targets)[0]?.actor;
      const roll = await new Roll(`${2 * Math.max(1, target?.system.attributes.tier?.base ?? 1)}d6`).evaluate();
      chips.push(`+${await gain(actor, "reiryoku", roll.total)} Reiryoku`);
      break;
    }
    case "blade-master-falling-moon-2-edge": {
      const weapon = findForge(actor, "spirit");
      const base = weapon?.system.damage?.base;
      if ( base?.denomination ) await postDamage(actor, `2d${base.denomination}`, Array.from(base.types ?? [])[0] ?? "slashing", item.name, { critical, meta: { weapon: true, itemUuid: weapon.uuid } });
      break;
    }
  }
  return postCard(actor, { title: item.name, item, chips, body: item.system.description.value, kicker: item.system.requirements ?? "" });
}

/** All In: the next attack is less accurate and hits harder. */
export async function toggleAllIn(actor, item=null) {
  const on = !actor.getFlag(ID, "allIn");
  if ( on ) await actor.setFlag(ID, "allIn", true); else await actor.unsetFlag(ID, "allIn");
  const prof = actor.system.attributes.prof ?? 2;
  return postCard(actor, { title: "All In", item, chips: on ? [`Next attack −${prof}`, `Damage +${2 * prof} on a hit`] : ["Not this time"] });
}

/** A noble clan replaces the perk of the Origin, and nobody has two clans or two divisions. */
export async function replaceOrigin(item) {
  const category = item.getFlag(ID, "category");
  if ( !item.actor || !["clan", "division"].includes(category) ) return;
  const old = item.actor.items.filter(i => (i.id !== item.id) && ((i.getFlag(ID, "category") === category)
    || ((category === "clan") && (i.getFlag(ID, "category") === "perk"))));
  if ( !old.length ) return;
  const names = old.map(i => i.name).join(", ");
  await item.actor.deleteEmbeddedDocuments("Item", old.map(i => i.id));
  ui.notifications.info(`${item.name} replaces: ${names}`);
}
