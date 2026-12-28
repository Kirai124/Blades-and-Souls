import * as R from "./rules.mjs";
import { findForge, forgeOf, ID } from "./state.mjs";
import { ask, d20, esc, natural, postCard, sign, warn } from "./chat.mjs";
import { setHunger } from "./workflows.mjs";

const PATH = `flags.${ID}.training`;
const MARKS = 6;
const PER_TIER = 2;
const EVENTS = [
  "Something expensive breaks. It belongs to a captain.", "Somebody has been watching you and wants to fight.", "You overdo it. One level of exhaustion.",
  "You discover something by accident. Gain 1 Mark anyway.", "Your weapon laughs at you. Out loud.", "The training ground is no longer there. What is there now?"
];
export const ACTIVITIES = [
  { id: "train", icon: "fa-solid fa-dumbbell", label: "Train", text: "Training Check for Training Marks" },
  { id: "inner", icon: "fa-solid fa-moon", label: "Inner World", text: "You visit your spirit. This can give you a Bond Mark" },
  { id: "friends", icon: "fa-solid fa-user-group", label: "Friends", text: "Play a short scene. Both of you regain spent Resolve" },
  { id: "work", icon: "fa-solid fa-coins", label: "Work", text: "Tier × 10 Kan, twice as much with a successful check" },
  { id: "research", icon: "fa-solid fa-book-open", label: "Research", text: "One question about a person, a place or a weapon. DC 15" },
  { id: "feed", icon: "fa-solid fa-link", label: "Feed the blade", text: "The Hunger of your Sealed Blade drops by 1" },
  { id: "heal", icon: "fa-solid fa-heart", label: "Heal", text: "Advantage on your next save against a disease. Work on a Lasting Wound" }
];

/** Everything saved for the training of an actor. */
export function trainingOf(actor) {
  const t = actor.getFlag(ID, "training");
  const saved = foundry.utils.getType(t) === "Object" ? t : {};
  return { days: 0, spent: 0, marks: 0, boons: 0, advantage: false, taken: {}, once: {}, goals: {}, log: [], ...foundry.utils.deepClone(saved) };
}
const tierOf = actor => Math.max(1, actor.system.attributes.tier?.base ?? 1);
const update = (actor, changes) => actor.update(Object.fromEntries(Object.entries(changes).map(([k, v]) => [`${PATH}.${k}`, v])));
const line = (t, text) => [{ day: t.spent, text }, ...(Array.isArray(t.log) ? t.log : [])].slice(0, 300);

/** The Training tab. */
export function trainingContext(sheet, context) {
  const actor = sheet.actor;
  const t = trainingOf(actor);
  const tier = tierOf(actor);
  const blade = findForge(actor, "sealed");
  const notes = actor.getFlag(ID, "world") ?? {};
  context.training = {
    days: t.days, spent: t.spent, marks: Array.fromRange(MARKS, 1).map(n => ({ n, on: n <= t.marks })), marksValue: t.marks, boons: t.boons,
    taken: t.taken[tier] ?? 0, perTier: PER_TIER, tier, full: (t.taken[tier] ?? 0) >= PER_TIER, dc: R.trainingDC(tier), advantage: t.advantage, isGM: game.user.isGM,
    activities: ACTIVITIES.filter(a => (a.id !== "feed") || blade),
    goals: Object.entries(t.goals).filter(([, g]) => g).map(([id, g]) => {
      const max = Math.max(1, Number(g.max) || 1);
      const value = Math.max(0, Number(g.value) || 0);
      return { id, path: `${PATH}.goals.${id}`, name: g.name ?? "", note: g.note ?? "", value, max, pct: Math.min(100, Math.round((value / max) * 100)), done: value >= max, by: { days: g.by !== "marks", marks: g.by === "marks" } };
    }),
    log: (Array.isArray(t.log) ? t.log : []).slice(0, 300),
    // Notes from before this tab existed
    notes: { name: `flags.${ID}.world.training`, value: notes.training ?? "" }, old: [notes.trainingMarks && `Training Marks: ${notes.trainingMarks}`, notes.boons && `Boons: ${notes.boons}`].filter(Boolean).join(" · ")
  };
  return context;
}

/** Six Marks become a Boon, twice per Base Tier. */
function settle(t, tier) {
  let made = 0;
  while ( (t.marks >= MARKS) && ((t.taken[tier] ?? 0) < PER_TIER) ) {
    t.marks -= MARKS;
    t.boons += 1;
    t.taken[tier] = (t.taken[tier] ?? 0) + 1;
    made++;
  }
  t.marks = Math.clamp(t.marks, 0, MARKS);
  return made;
}

export async function setMarks(actor, n) {
  const t = trainingOf(actor);
  t.marks = Math.max(0, t.marks === n ? n - 1 : n);
  const made = settle(t, tierOf(actor));
  if ( made ) ui.notifications.info(`${actor.name}: +${made} Training Boon`);
  return update(actor, { marks: t.marks, boons: t.boons, taken: t.taken });
}
export async function changeDays(actor, delta) {
  const t = trainingOf(actor);
  return update(actor, { days: Math.max(0, t.days + delta) });
}
export async function changeBoons(actor, delta) {
  const t = trainingOf(actor);
  return update(actor, { boons: Math.max(0, t.boons + delta) });
}

/** The GM gives free days to one character or to the whole group. */
export async function giveDays(actor) {
  const pick = await ask({
    title: "Give free days", icon: "fa-solid fa-calendar-plus",
    content: `<div class="checks"><label>Free days <input type="number" name="days" value="3" min="1" max="999"></label>
      <label><input type="checkbox" name="all"> All player characters</label></div>`,
    buttons: [{ action: "ok", label: "Give", icon: "fa-solid fa-calendar-plus" }]
  });
  const days = Math.floor(Number(pick?.days) || 0);
  if ( days <= 0 ) return;
  const actors = pick.all ? game.actors.filter(a => (a.type === "character") && a.hasPlayerOwner) : [actor];
  if ( pick.all && !actors.includes(actor) ) actors.push(actor);
  for ( const a of actors ) await changeDays(a, days);
  return postCard(actor, { title: `${days} free ${days === 1 ? "day" : "days"}`, kicker: actors.map(a => a.name).join(", ") });
}

/* -------------------------------------------- */

const abilityOptions = actor => {
  const list = Object.entries(actor.system.abilities).sort((a, b) => b[1].mod - a[1].mod);
  return list.map(([k, a]) => `<option value="${k}">${esc(CONFIG.DND5E.abilities[k]?.label ?? k)} ${sign(a.mod)}</option>`).join("");
};
const check = (actor, ability) => (actor.system.attributes.prof ?? 0) + (actor.system.abilities[ability]?.mod ?? 0);
const start = label => [{ action: "ok", label, icon: "fa-solid fa-play" }];

/** Spend a free day on one activity. */
export async function doActivity(actor, id, goalId="") {
  const activity = ACTIVITIES.find(a => a.id === id);
  if ( !activity ) return;
  const t = trainingOf(actor);
  const goals = Object.entries(t.goals).filter(([, g]) => g);
  const tier = tierOf(actor);
  const goalSelect = `<label class="wide">Goal <select name="goal"><option value="">None</option>${goals.map(([k, g]) => `<option value="${k}" ${k === goalId ? "selected" : ""}>${esc(g.name || "Goal")}</option>`).join("")}</select></label>`;
  const abilitySelect = `<label>Ability <select name="ability">${abilityOptions(actor)}</select></label>`;
  const content = {
    train: `<p class="lead">d20 + Proficiency + ability against DC ${R.trainingDC(tier)}</p>${goals.length ? goalSelect : ""}<label class="wide">What do you train, and how?<input type="text" name="text" value=""></label>
      <div class="checks">${abilitySelect}<label><input type="checkbox" name="ally"> With an ally (advantage)</label><label><input type="checkbox" name="master"> With a master (+1 Mark)</label>
      <label><input type="checkbox" name="hurt"> Wounded or exhausted (disadvantage)</label><label><input type="checkbox" name="evening"> One evening in your Inner World (costs no day)</label></div>
      ${t.advantage ? '<p class="hint">Your last Training Check failed: this one has advantage.</p>' : ""}`,
    work: `<div class="checks">${abilitySelect}</div><label class="wide">What do you do?<input type="text" name="text"></label>`,
    research: `<label class="wide">Your question<input type="text" name="text"></label><div class="checks">${abilitySelect}</div>`,
    friends: '<label class="wide">Who do you spend the day with?<input type="text" name="text"></label>'
  }[id] ?? `<p class="lead">${esc(activity.text)}.</p>${goals.length ? goalSelect : ""}<label class="wide">What happens?<input type="text" name="text"></label>`;
  const pick = await ask({ title: activity.label, icon: activity.icon, content, buttons: start(id === "train" ? "Train" : "Spend the day") });
  if ( !pick ) return;

  const free = !!pick.evening;
  if ( !free && (t.days < 1) ) {
    if ( !game.user.isGM ) return warn("You have no free days left. Your GM can give you some.");
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: activity.label }, content: "<p>No free days left. Do it anyway?</p>", rejectClose: false });
    if ( !ok ) return;
  }
  const note = String(pick.text ?? "").trim();
  const chips = [];
  const changes = {};
  let gained = 0;
  let result = "";

  if ( id === "train" ) {
    const mode = Math.sign((pick.ally || t.advantage ? 1 : 0) - (pick.hurt ? 1 : 0));
    const roll = await d20(check(actor, pick.ability), { mode, actor, flavor: `Training Check (DC ${R.trainingDC(tier)})${note ? `: ${esc(note)}` : ""}` });
    const die = natural(roll);
    gained = R.trainingMarks(roll.total, tier, { natural: die, master: !!pick.master });
    changes.advantage = !gained;
    result = gained ? `+${gained} ${gained === 1 ? "Mark" : "Marks"}` : "Failed, advantage next time";
    chips.push(`${roll.total} / DC ${R.trainingDC(tier)}`);
    if ( die === 1 ) {
      const event = (await new Roll("1d6").evaluate()).total;
      chips.push(`Something happens: ${EVENTS[event - 1]}`);
      if ( event === 4 ) gained += 1;
      if ( event === 3 ) await actor.update({ "system.attributes.exhaustion": Math.min(6, (actor.system.attributes.exhaustion ?? 0) + 1) });
    }
  }
  else if ( id === "work" ) {
    const dc = R.trainingDC(tier);
    const roll = await d20(check(actor, pick.ability), { actor, flavor: `Work (DC ${dc})` });
    const kan = tier * 10 * (roll.total >= dc ? 2 : 1);
    await actor.update({ "system.currency.kan": (actor.system.currency.kan ?? 0) + kan });
    result = `+${kan} Kan`;
  }
  else if ( id === "research" ) {
    const roll = await d20(check(actor, pick.ability), { actor, flavor: "Research (DC 15)" });
    result = roll.total >= 15 ? "A good answer" : "No clear answer";
    chips.push(`${roll.total} / DC 15`);
  }
  else if ( id === "friends" ) {
    const r = actor.system.attributes.resolve;
    if ( r && (r.value < r.effectiveMax) ) await actor.update({ "system.attributes.resolve.value": r.effectiveMax });
    result = "Resolve is back";
  }
  else if ( id === "feed" ) {
    const blade = findForge(actor, "sealed");
    if ( blade ) await setHunger(blade, Math.max(0, (forgeOf(blade).hunger ?? 0) - 1));
    result = "Hunger −1";
  }
  else if ( id === "inner" ) result = "Maybe a Bond Mark: your GM decides";
  else if ( id === "heal" ) result = "Advantage on the next save against a disease";

  t.marks += gained;
  const made = settle(t, tier);
  if ( made ) chips.push(`+${made} Training Boon`);
  else if ( gained && (t.marks >= MARKS) ) chips.push("Your Marks are full. Only a Training Arc or the next Tier brings you further");
  if ( !free ) { changes.days = Math.max(0, t.days - 1); t.spent += 1; changes.spent = t.spent; }
  const goal = t.goals[pick.goal];
  if ( goal ) {
    const step = goal.by === "marks" ? gained : 1;
    if ( step ) {
      const value = (Number(goal.value) || 0) + step;
      changes[`goals.${pick.goal}.value`] = value;
      chips.push(`${goal.name || "Goal"}: ${value} / ${goal.max}`);
      if ( (value >= goal.max) && (value - step < goal.max) ) chips.push(`${goal.name || "Goal"} is complete`);
    }
  }
  const text = [activity.label, goal?.name, note, result, made ? `+${made} Boon` : ""].filter(Boolean).join(" · ");
  await update(actor, { ...changes, marks: t.marks, boons: t.boons, taken: t.taken, log: line(t, text) });
  return postCard(actor, { title: activity.label, kicker: [goal?.name, note].filter(Boolean).join(" · "), chips: [result, ...chips] });
}

/* -------------------------------------------- */

export async function addGoal(actor) {
  const pick = await ask({
    title: "New goal", icon: "fa-solid fa-bullseye",
    content: `<label class="wide">What do you want to reach?<input type="text" name="name" placeholder="Bankai, a new Technique, Hakuda ..."></label>
      <div class="checks"><label>It takes <input type="number" name="max" value="6" min="1" max="999"></label><label><select name="by"><option value="days">Days</option><option value="marks">Training Marks</option></select></label></div>`,
    buttons: [{ action: "ok", label: "Create", icon: "fa-solid fa-plus" }]
  });
  if ( !pick ) return;
  return update(actor, { [`goals.${foundry.utils.randomID(8)}`]: { name: pick.name || "Goal", value: 0, max: Math.max(1, pick.max || 1), by: pick.by, note: "" } });
}
export async function changeGoal(actor, id, delta) {
  const g = trainingOf(actor).goals[id];
  if ( g ) return update(actor, { [`goals.${id}.value`]: Math.max(0, (Number(g.value) || 0) + delta) });
}
export async function removeGoal(actor, id) {
  const g = trainingOf(actor).goals[id];
  if ( !g ) return;
  const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Remove goal" }, content: `<p>Remove <strong>${esc(g.name || "Goal")}</strong>?</p>`, rejectClose: false });
  if ( ok ) return actor.update({ [`${PATH}.goals.${id}`]: _del });
}

/** Choose a Boon from the compendium and put it on the sheet. */
export async function spendBoon(actor) {
  const t = trainingOf(actor);
  const tier = tierOf(actor);
  const pack = game.packs.get(`${ID}.training`);
  if ( !pack ) return;
  if ( t.boons < 1 ) return warn("You have no Training Boon to spend.");
  const docs = (await pack.getDocuments()).filter(d => d.getFlag(ID, "category") === "boon")
    .sort((a, b) => (a.getFlag(ID, "cost") - b.getFlag(ID, "cost")) || a.name.localeCompare(b.name));
  const once = d => ["boon-body", "boon-soul", "boon-breath"].includes(d.system.identifier) && !!t.once[`${d.system.identifier}-${tier}`];
  const open = docs.filter(d => (d.getFlag(ID, "cost") <= t.boons) && !once(d));
  const pick = await ask({
    title: `Spend a Boon (${t.boons})`, icon: "fa-solid fa-star", width: 520,
    content: open.map((d, i) => `<label class="option"><input type="radio" name="boon" value="${d.id}" ${i ? "" : "checked"}><span><b>${esc(d.name.replace(/^Boon: /, ""))}</b> (${d.getFlag(ID, "cost")})
      ${esc(foundry.utils.stripHTML?.(d.system.description.value) ?? d.system.description.value.replace(/<[^>]+>/g, " "))}</span></label>`).join(""),
    buttons: [{ action: "ok", label: "Choose", icon: "fa-solid fa-star" }]
  });
  const doc = open.find(d => d.id === pick?.boon);
  if ( !doc ) return;
  const cost = doc.getFlag(ID, "cost");
  const name = doc.name.replace(/^Boon: /, "");
  // The log first: some Boons ask a question as soon as they are on the sheet
  await update(actor, { boons: t.boons - cost, [`once.${doc.system.identifier}-${tier}`]: true, log: line(t, `Boon: ${name}`) });
  await postCard(actor, { title: `Training Boon: ${name}`, item: doc, body: doc.system.description.value });
  await actor.createEmbeddedDocuments("Item", [game.items.fromCompendium(doc)]);
}

/** A Boon has been used up: the log remembers what became of it. */
export async function finishBoon(actor, name, what) {
  const t = trainingOf(actor);
  const log = Array.isArray(t.log) ? t.log : [];
  const entry = log.find(l => l.text === `Boon: ${name}`);
  if ( entry ) entry.text = `Boon: ${name} → ${what}`;
  else log.unshift({ day: t.spent, text: `Boon: ${name} → ${what}` });
  return update(actor, { log });
}
