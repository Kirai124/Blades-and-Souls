import * as R from "./rules.mjs";
import {
  aspectOf, BOND_NAMES, DATA, FORGE, forgeOf, hasFeature, ID, LOYALTY_NAMES, pointsFor, priceFor, RACES, raceOf, sleepingSoul
} from "./state.mjs";
import { syncWeapons, weaponUpdate } from "./forge-sync.mjs";
import { commandCheck, setHunger } from "./workflows.mjs";
import { warn } from "./chat.mjs";
import { bladeText } from "./create.mjs";
import { awakenLost, endLost, LOST_TRIGGERS, lostOf, previewLost } from "./lost-form.mjs";
import { currentPicture, defaultPicture, isOwnPicture, pickFile, playVoice, showPicture } from "./media.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const STAGE_LABEL = { sealed: "Sealed", first: "First Release", second: "Second Release", final: "Final Release", blade: "Blade", overlay: "Overlay" };
const SIZES = { first: ["minor", "major"], second: ["minor", "major", "grand"], final: ["minor", "major", "grand", "ultimate"], overlay: ["minor", "major"] };
const TWICE = new Set(["charged-edge", "shell"]);
const plain = html => foundry.utils.stripHTML?.(html) ?? String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/**
 * One window for everything that is forged: the Spirit Weapon of every race, a Sealed Blade and the Overlay of a hybrid.
 * Every change is saved at once.
 */
export class SoulForge extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options={}) {
    super(options);
    this.item = options.item;
    this.kind = forgeOf(this.item)?.kind ?? (this.item.type === "subrace" ? "overlay" : "spirit");
    this.step = this.kind === "overlay" ? "effects" : "form";
    this.stage = this.kind === "sealed" ? "blade" : this.kind === "overlay" ? "overlay" : "first";
    this.formStage = "sealed";
    this.filter = "all";
    this.search = "";
  }

  static DEFAULT_OPTIONS = {
    classes: ["bns-forge"],
    tag: "div",
    position: { width: 1000, height: 780 },
    window: { icon: "fa-solid fa-khanda", resizable: true },
    actions: {
      step: SoulForge.#onStep, stage: SoulForge.#onStage, filter: SoulForge.#onFilter, form: SoulForge.#onForm, set: SoulForge.#onSet,
      pick: SoulForge.#onPick, effect: SoulForge.#onEffect, flaw: SoulForge.#onFlaw, number: SoulForge.#onNumber, command: SoulForge.#onCommand,
      picture: SoulForge.#onPicture, clearPicture: SoulForge.#onClearPicture, showPicture: SoulForge.#onShowPicture,
      voice: SoulForge.#onVoice, clearVoice: SoulForge.#onClearVoice, playVoice: SoulForge.#onPlayVoice, done: SoulForge.#onDone,
      lostFile: SoulForge.#onLostFile, lostClear: SoulForge.#onLostClear, lostPlay: SoulForge.#onLostPlay, lostDo: SoulForge.#onLostDo
    }
  };

  static PARTS = { forge: { template: `systems/${ID}/templates/bleach/soul-forge.hbs`, scrollable: [".fg-mid", ".fg-steps", ".fg-sum"] } };

  /** Open the window of an item. */
  static open(item, step="") {
    if ( !item ) return;
    if ( !item.isOwner ) return warn(game.i18n.localize("BNS.NotYours"));
    const id = `soul-forge-${item.uuid.replaceAll(".", "-")}`;
    const known = foundry.applications.instances.get(id);
    const app = known ?? new SoulForge({ id, item });
    if ( step ) app.step = step;
    return app.render({ force: true });
  }

  get title() {
    return `${this.kind === "sealed" ? "Sealed Blade" : this.kind === "overlay" ? "Overlay" : "Soul Forge"}: ${this.item.name}`;
  }
  get actor() { return this.item.actor; }
  get forge() { return forgeOf(this.item) ?? { kind: this.kind }; }
  get race() { return this.kind === "overlay" ? this.item.system.parentRace : (this.forge.race || raceOf(this.actor) || "soul-reaper"); }
  get tier() { return this.actor?.system.attributes.tier?.base ?? 7; }

  async save(changes) {
    const update = { [`flags.${ID}.forge.kind`]: this.kind };
    for ( const [k, v] of Object.entries(changes) ) update[`flags.${ID}.forge.${k}`] = v;
    await this.item.update(update);
    // A self-made blade describes itself until somebody writes an own text
    if ( this.forge.auto ) {
      const value = bladeText(this.forge);
      if ( value !== this.item.system.description.value ) await this.item.update({ "system.description.value": value }, { bnsSync: true });
    }
    if ( this.actor ) await syncWeapons(this.actor);
    else if ( this.item.type === "weapon" ) await this.item.update(weaponUpdate(this.item, null), { bnsSync: true });
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.item.apps[this.id] = this;
    if ( this.actor ) this.actor.apps[this.id] = this;
  }
  _onClose(options) {
    super._onClose(options);
    delete this.item.apps[this.id];
    if ( this.actor ) delete this.actor.apps[this.id];
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.element.dataset.race = this.kind === "sealed" ? "blade" : this.race;
    this.element.querySelectorAll("[data-field]").forEach(el => el.addEventListener("change", () => {
      const value = el.type === "checkbox" ? el.checked : el.dataset.dtype === "Number" ? Number(el.value) : el.value;
      if ( el.dataset.item ) return this.item.update({ [el.dataset.item]: value });
      return this.save({ [el.dataset.field]: value });
    }));
    const search = this.element.querySelector("[data-search]");
    search?.addEventListener("input", () => { this.search = search.value; this.#applySearch(); });
    this.#applySearch();
  }
  #applySearch() {
    const q = this.search.toLowerCase();
    this.element.querySelectorAll(".fg-row[data-name]").forEach(el => { el.hidden = !!q && !el.dataset.name.includes(q); });
    this.element.querySelectorAll(".fg-group").forEach(g => { g.hidden = !g.querySelector(".fg-row:not([hidden])"); });
  }

  /* -------------------------------------------- */

  #steps() {
    const f = this.forge;
    const aspect = aspectOf(f);
    const count = () => Object.values(f.effects ?? {}).flat().length;
    const flaws = Object.values(f.flaws ?? {}).flat().length;
    const race = RACES[this.race];
    const extras = [...(f.shapes ?? []).map(s => DATA[race?.shapeKey]?.get(s)?.name), ...(f.schriften ?? []).map(s => DATA.schriften.get(s)?.name), ...(f.kinds ?? []).map(s => DATA.fullbringKinds.get(s)?.name)].filter(Boolean);
    const steps = {
      form: ["Form", DATA.forms.get(f.form)?.name ?? "—"],
      aspect: ["Aspect", aspect?.name ?? "—"],
      nature: ["Nature", DATA.natures.get(f.nature)?.name ?? "—"],
      race: [race?.label ?? "Race", extras.join(", ") || "—"],
      effects: ["Effects", `${count()} chosen`],
      flaws: ["Flaws", flaws ? `${flaws} chosen` : "None"],
      name: this.kind === "spirit" ? ["Name, picture, voice", f.names?.first || "—"] : [this.kind === "sealed" ? "Picture and voice" : "Voice", this.#mediaCount(f)],
      will: ["Will and Hunger", `Loyalty ${f.loyalty ?? 0} · Hunger ${f.hunger ?? 0}`],
      evolutions: ["Evolutions", `${(f.evolutions ?? []).length} chosen`],
      hidden: ["Hidden form", `GM only · ${f.lost?.active ? "awake" : !f.lost?.on ? "off" : f.lost.used ? "used" : "ready"}`]
    };
    const list = { spirit: ["form", "aspect", "nature", "effects", "flaws", "race", "name"], sealed: ["form", "aspect", "effects", "flaws", "will", "evolutions", "name"], overlay: ["aspect", "effects", "name", ...(game.user.isGM ? ["hidden"] : [])] }[this.kind];
    return list.map(id => ({ id, label: steps[id][0], value: steps[id][1], on: this.step === id }));
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const f = this.forge;
    const race = RACES[this.race] ?? RACES["soul-reaper"];
    const aspect = aspectOf(f);
    const a = this.actor?.system.attributes;
    const bond = a?.soul?.bond ?? 1;
    const step = this.step;
    const spirit = this.kind === "spirit";
    const need = s => R.STAGE_NEEDS[s];
    const tabs = spirit && ["effects", "flaws", "name"].includes(step)
      ? ["first", "second", "final"].map(s => ({ id: s, label: race.releases[s], on: this.stage === s, off: this.tier < need(s).tier }))
      : spirit && step === "form" ? ["sealed", "first", "second", "final"].map(s => ({ id: s, label: s === "sealed" ? "Sealed" : race.releases[s], on: this.formStage === s, off: (s !== "sealed") && (this.tier < need(s).tier) })) : [];
    const stage = this.stage;
    const points = pointsFor(this.actor, f, stage, this.tier);
    const spent = priceFor(f, stage);
    const tier = a?.tier?.current ?? Math.max(2, this.tier);
    const b = this.actor?.bleach;
    Object.assign(context, {
      title: this.kind === "sealed" ? "Sealed Blade" : this.kind === "overlay" ? "Overlay" : "Soul Forge",
      icon: `systems/${ID}/assets/races/${race.icon}.webp`, bladeIcon: this.kind === "sealed" ? `systems/${ID}/assets/icons/sealed.svg` : "",
      itemName: this.item.name, owner: this.actor?.name ?? "", raceLabel: race.label, steps: this.#steps(), step, tabs, stage, forge: f,
      is: { [step]: true, spirit, sealed: this.kind === "sealed", overlay: this.kind === "overlay" }, isGM: game.user.isGM, filter: { [this.filter]: true }, search: this.search,
      points, spent, over: spent > points, pips: Array.fromRange(Math.max(points, spent)).map(i => ({ on: i < spent, over: i >= points })),
      stageLabel: spirit ? race.releases[stage] : STAGE_LABEL[stage], locked: spirit && points === 0,
      needText: spirit ? `Tier ${need(stage).tier} · Bond ${need(stage).bond}` : "",
      signature: tier >= 2 ? `${R.signatureDice(tier, b?.signatureExtra ?? 0)}d${b?.signatureFaces ?? 8} · ${R.signatureCost(tier)} Reiryoku` : "From Tier 2 on",
      aspect, affinity: aspect && !["blade", "overlay"].includes(stage) ? aspect.affinity.join(", ") : "—",
      name: spirit ? f.names?.[stage] : "", command: spirit ? f.command : "",
      bond, bondName: BOND_NAMES[bond], marks: [1, 2, 3].map(n => ({ on: n <= (a?.soul?.marks ?? 0) }))
    });

    if ( step === "form" ) {
      const current = this.formStage === "sealed" ? f.form : (f.forms?.[this.formStage] || "");
      context.inherit = this.formStage !== "sealed" ? { on: !current, key: `forms.${this.formStage}` } : null;
      context.forms = FORGE.forms.map(x => ({ ...x, on: x.id === current, rangeText: x.ranged ? `${x.range} ft.` : x.range > 5 ? `${x.range} ft. reach` : "Melee" }));
    }
    if ( step === "aspect" ) {
      const groups = Map.groupBy ? Map.groupBy(FORGE.aspects, x => x.group) : FORGE.aspects.reduce((m, x) => m.set(x.group, [...(m.get(x.group) ?? []), x]), new Map());
      context.aspects = Array.from(groups, ([label, list]) => ({ label, list: list.map(x => ({ ...x, on: f.aspect === x.id, typeLabel: CONFIG.DND5E.damageTypes[x.type]?.label ?? x.type, affinityText: x.affinity.join(", ") })) }));
      context.custom = { on: f.aspect === "custom", ...f.custom };
      context.damageTypes = Object.fromEntries(Object.entries(CONFIG.DND5E.damageTypes).map(([k, v]) => [k, v.label]));
      context.effectNames = Object.fromEntries(FORGE.effects.map(e => [e.name, e.name]));
    }
    if ( step === "nature" ) context.natures = FORGE.natures.map(x => ({ ...x, on: f.nature === x.id }));
    if ( step === "effects" ) {
      const chosen = f.effects?.[stage] ?? [];
      const sizes = stage === "blade" ? ["minor", "major", ...((f.bladeTier ?? 1) >= 5 ? ["grand"] : [])] : SIZES[stage];
      const affinity = new Set(["blade", "overlay"].includes(stage) ? [] : aspect?.affinity ?? []);
      const groups = {};
      for ( const e of FORGE.effects ) {
        const count = chosen.filter(id => id === e.id).length;
        const allowed = sizes.includes(e.size);
        const price = priceFor({ ...f, effects: { ...f.effects, [stage]: [...chosen, e.id] } }, stage) - spent;
        const can = allowed && (spent + price <= points);
        if ( (this.filter === "can") && !can && !count ) continue;
        if ( (this.filter === "chosen") && !count ) continue;
        (groups[e.cat] ??= { label: e.cat, list: [] }).list.push({
          ...e, count, on: count > 0, twice: count > 1, locked: !allowed, cheap: affinity.has(e.name) && (e.cost > 1), low: e.cost - 1,
          search: `${e.name} ${plain(e.text)}`.toLowerCase(), leak: (stage === "blade") && (e.size === "minor") && count, leaking: f.leak === e.id,
          always: (stage === "first") && (e.size === "minor") && count && hasFeature(this.actor, "even-while-it-sleeps"), alwaysOn: f.always === e.id,
          choice: (e.id === "second-skin") && count ? { value: f.choices?.["second-skin"] ?? "" } : null
        });
      }
      context.groups = Object.values(groups);
      context.damageTypes = Object.fromEntries(Object.entries(CONFIG.DND5E.damageTypes).map(([k, v]) => [k, v.label]));
    }
    if ( step === "flaws" ) context.flaws = FORGE.flaws.map(x => ({ ...x, on: (f.flaws?.[stage] ?? []).includes(x.id) }));
    if ( step === "race" ) context.sections = this.#raceSections(f);
    if ( (step === "hidden") && game.user.isGM ) {
      const lost = lostOf(this.actor, this.item);
      const file = id => decodeURIComponent((lost[id] ?? "").split("/").pop());
      context.lost = {
        ...lost, item: null, saved: f.lost ?? {}, triggers: LOST_TRIGGERS, soundName: file("sound"), voiceName: file("voice"), hasActor: !!this.actor,
        friends: lost.trigger === "friend" ? Object.fromEntries(game.actors.filter(x => (x !== this.actor) && (x.type === "character" || x.id === lost.friend)).map(x => [x.id, x.name])) : null
      };
    }
    if ( step === "name" ) {
      const media = id => ({ picture: isOwnPicture(f.images?.[id]) ? f.images[id] : "", voice: f.voices?.[id] ?? "", voiceName: decodeURIComponent((f.voices?.[id] ?? "").split("/").pop()) });
      context.sealedPicture = this.kind === "overlay" ? null : { picture: isOwnPicture(f.images?.sealed || this.item.img) ? (f.images?.sealed || this.item.img) : "" };
      context.names = spirit ? ["first", "second", "final"].map(s => ({
        id: s, label: race.releases[s], name: f.names?.[s] ?? "", look: f.looks?.[s] ?? "", first: s === "first", words: true, pictures: true, ...media(s)
      })) : this.kind === "sealed" ? [{ id: "blade", label: "Unsealed", pictures: true, ...media("blade") }] : [{ id: "overlay", label: "When it awakens", ...media("overlay") }];
    }
    if ( this.kind === "sealed" ) {
      const t = Math.clamp(f.bladeTier ?? 1, 1, 7);
      Object.assign(context, {
        bladeTier: t, dc: R.BLADE_DC[t] + (f.asleep ? 2 : 0), loyalty: f.loyalty ?? 0, loyaltyName: LOYALTY_NAMES[f.loyalty ?? 0],
        loyaltyPips: [1, 2, 3, 4, 5].map(n => ({ n, on: n <= (f.loyalty ?? 0) })), hungerPips: [1, 2, 3, 4, 5, 6].map(n => ({ n, on: n <= (f.hunger ?? 0) })),
        markPips: [1, 2, 3].map(n => ({ n, on: n <= (f.loyaltyMarks ?? 0) })),
        evolutions: FORGE.evolutions.map(x => ({ ...x, on: (f.evolutions ?? []).includes(x.id) })), evolutionMax: [3, 5, 7].filter(n => t >= n).length,
        hungerText: (f.hunger ?? 0) >= 6 ? "Takeover" : f.hunger === 5 ? "It is starving" : f.hunger >= 3 ? "It is restless" : "It is calm"
      });
    }
    return context;
  }

  /** Choices only one race has. */
  #raceSections(f) {
    const race = this.race;
    const final = this.tier >= 6;
    const make = (key, label, list, max, hint="", value=f[key]) => ({
      key, label, max, hint, list: list.map(x => ({ ...x, on: Array.isArray(value) ? value.includes(x.id) : value === x.id }))
    });
    const shapes = (label, list) => make("shapes", label, list, final ? 2 : 1, "One for the Second Release, a second one for the Final Release.");
    const text = (key, label, value) => ({ key, label, field: true, value: value ?? "" });
    if ( race === "soul-reaper" ) return [
      shapes("Bankai Shape", FORGE.bankaiShapes), make("special", "Special Zanpakuto", FORGE.specials, 1, "At most one, with permission of your GM.")
    ];
    if ( race === "quincy" ) return [
      make("schriften", "Schrift", FORGE.schriften.map(s => ({ ...s, name: `${s.letter} · ${s.name}${s.own ? " *" : ""}` })), final ? 2 : 1, "Carved into your soul with the Second Release."),
      make("arrowheads", "Arrowheads", FORGE.arrowheads, 12, `Two at Tier 1 and one more at each new Tier: ${1 + Math.max(1, this.tier) + (hasFeature(this.actor, "arrow-school") ? 2 : 0)}. Each costs ${2 * Math.max(1, this.tier)} Reiryoku.`),
      make("tradition", "Tradition", FORGE.traditions, 1, "From Tier 2 on."), text("oath", "Oath: I will never ... / I will always ...", f.oath), text("secondForms", "More forms of your arsenal", f.secondForms)
    ];
    if ( race === "hollow" ) return [
      make("despair", "Cause of Despair", FORGE.despairs, 1), shapes("Shape of the Resurrección", FORGE.beastShapes),
      text("mask", "Mask and hole", f.mask)
    ];
    return [
      make("kinds", "Kind of Fullbring", FORGE.fullbringKinds, 2, "One at Tier 2. A second one through a Feat or your second object."),
      shapes("Form of Completion", FORGE.completions), text("memory", "The memory: who gave it to you, and what do you not want to remember?", f.memory)
    ];
  }

  /* -------------------------------------------- */

  static #onStep(event, target) { this.step = target.dataset.id; this.render(); }
  static #onStage(event, target) {
    if ( this.step === "form" ) this.formStage = target.dataset.id; else this.stage = target.dataset.id;
    this.render();
  }
  static #onFilter(event, target) { this.filter = target.dataset.id; this.render(); }
  static #onForm(event, target) {
    const id = target.dataset.id;
    if ( this.formStage === "sealed" ) {
      const old = DATA.forms.get(this.forge.form)?.type;
      const types = Array.from(this.item.system.damage?.base?.types ?? []);
      if ( !types.length || (types[0] === old) ) this.item.update({ "system.damage.base.types": [DATA.forms.get(id).type] });
      return this.save({ form: id });
    }
    return this.save({ [`forms.${this.formStage}`]: id });
  }
  static #onSet(event, target) {
    if ( event.target.closest("[data-field]") ) return;
    const { key, id } = target.dataset;
    const now = foundry.utils.getProperty(this.forge, key);
    return this.save({ [key]: now === id ? "" : id });
  }
  static #onPick(event, target) {
    const { key, id } = target.dataset;
    const max = Number(target.dataset.max);
    if ( ["special", "tradition", "despair"].includes(key) ) return this.save({ [key]: this.forge[key] === id ? "" : id });
    let list = [...(this.forge[key] ?? [])];
    if ( list.includes(id) ) list = list.filter(x => x !== id);
    else { list.push(id); if ( list.length > max ) list = max === 1 ? [id] : list.slice(0, max); }
    return this.save({ [key]: list });
  }
  static #onEffect(event, target) {
    if ( event.target.closest("[data-field], [data-action='set']") ) return;
    const id = target.dataset.id;
    const stage = this.stage;
    const effect = DATA.effects.get(id);
    let list = [...(this.forge.effects?.[stage] ?? [])];
    const count = list.filter(x => x === id).length;
    const max = TWICE.has(id) ? 2 : 1;
    if ( count >= max ) list = list.filter(x => x !== id);
    else {
      list.push(id);
      const sizes = stage === "blade" ? ["minor", "major", ...((this.forge.bladeTier ?? 1) >= 5 ? ["grand"] : [])] : SIZES[stage];
      const price = priceFor({ ...this.forge, effects: { [stage]: list } }, stage);
      const points = pointsFor(this.actor, this.forge, stage, this.tier);
      if ( !game.user.isGM && (!sizes.includes(effect.size) || (price > points)) ) return warn(game.i18n.localize(sizes.includes(effect.size) ? "BNS.NotEnoughPoints" : "BNS.EffectTooBig"));
    }
    return this.save({ [`effects.${stage}`]: list });
  }
  static #onFlaw(event, target) {
    const stage = this.stage;
    const list = this.forge.flaws?.[stage] ?? [];
    const id = target.dataset.id;
    if ( list.includes(id) ) return this.save({ [`flaws.${stage}`]: list.filter(x => x !== id) });
    const sum = [...list, id].reduce((s, x) => s + DATA.flaws.get(x).points, 0);
    if ( sum > 2 ) return warn(game.i18n.localize("BNS.FlawLimit"));
    return this.save({ [`flaws.${stage}`]: [...list, id] });
  }
  static async #onNumber(event, target) {
    const { key } = target.dataset;
    const n = Number(target.dataset.n);
    const now = this.forge[key] ?? 0;
    const value = target.dataset.delta ? now + Number(target.dataset.delta) : (now === n ? n - 1 : n);
    if ( key === "hunger" ) return setHunger(this.item, value);
    if ( (key === "loyaltyMarks") && (value >= 3) && ((this.forge.loyalty ?? 0) < 5) ) return this.save({ loyaltyMarks: 0, loyalty: (this.forge.loyalty ?? 0) + 1 });
    if ( key === "bladeTier" ) return this.save({ bladeTier: Math.clamp(value, 1, 7) });
    return this.save({ [key]: Math.max(0, value) });
  }
  static #onCommand() { if ( this.actor ) return commandCheck(this.actor, this.item); }
  /** A picture for the sealed weapon or one of its Releases. The item always shows the current form. */
  static #onPicture(event, target) {
    const { id } = target.dataset;
    return pickFile("image", this.forge.images?.[id], src => this.#savePicture(id, src));
  }
  async #savePicture(id, src) {
    const changes = { [`images.${id}`]: src };
    if ( (id !== "sealed") && !this.forge.images?.sealed ) changes["images.sealed"] = this.item.img;
    await this.save(changes);
    const picture = currentPicture(this.item);
    if ( picture && (this.item.img !== picture) ) await this.item.update({ img: picture }, { bnsSync: true });
  }
  static #onClearPicture(event, target) {
    const { id } = target.dataset;
    return this.#savePicture(id, id === "sealed" ? defaultPicture(this.item) : "");
  }
  static #onShowPicture(event, target) { return showPicture(target.getAttribute("src"), this.item.name); }
  static #onVoice(event, target) {
    const { id } = target.dataset;
    return pickFile("audio", this.forge.voices?.[id], src => this.save({ [`voices.${id}`]: src }));
  }
  static #onClearVoice(event, target) { return this.save({ [`voices.${target.dataset.id}`]: "" }); }
  static async #onPlayVoice(event, target) {
    if ( !(await playVoice(this.forge.voices?.[target.dataset.id])) ) warn(game.i18n.localize("BNS.VoiceFailed"));
  }
  #mediaCount(f) {
    const n = [...Object.values(f.images ?? {}).filter(isOwnPicture), ...Object.values(f.voices ?? {}).filter(Boolean)].length;
    return n ? `${n} added` : "None";
  }

  /* The hidden form. Only the GM ever sees this page. */
  static #onLostFile(event, target) {
    const { id } = target.dataset;
    const first = this.forge.lost?.on === undefined ? { "lost.on": true } : {};
    return pickFile(["sound", "voice"].includes(id) ? "audio" : "image", this.forge.lost?.[id], src => this.save({ [`lost.${id}`]: src, ...first }));
  }
  static #onLostClear(event, target) { return this.save({ [`lost.${target.dataset.id}`]: "" }); }
  static async #onLostPlay(event, target) {
    if ( !(await playVoice(this.forge.lost?.[target.dataset.id])) ) warn(game.i18n.localize("BNS.VoiceFailed"));
  }
  static #onLostDo(event, target) {
    if ( !game.user.isGM ) return;
    const { id } = target.dataset;
    if ( id === "preview" ) return previewLost(this.actor, this.item);
    if ( id === "ready" ) return this.save({ "lost.used": false });
    if ( !this.actor ) return;
    return id === "end" ? endLost(this.actor) : awakenLost(this.actor);
  }

  static #onDone() { return this.close(); }
}

/** Open the right window for an actor. */
export function openForge(actor, kind="spirit", item=null) {
  item ??= kind === "overlay" ? sleepingSoul(actor) : actor.items.find(i => forgeOf(i)?.kind === kind);
  if ( !item ) return warn(game.i18n.localize(kind === "sealed" ? "BNS.NoSealedBlade" : "BNS.NoSpiritWeapon"));
  return SoulForge.open(item);
}
