import ItemDataModel from "../abstract/item-data-model.mjs";
import ActivitiesTemplate from "./templates/activities.mjs";
import ItemDescriptionTemplate from "./templates/item-description.mjs";
import * as R from "../../bleach/rules.mjs";

const { ArrayField, BooleanField, NumberField, StringField } = foundry.data.fields;
const text = (label, initial="") => new StringField({ required: true, nullable: false, initial, label });
const flag = label => new BooleanField({ required: true, nullable: false, initial: false, label });

/** Data model for Techniques: Kido, Hollow powers, sword arts and everything else that costs Reiryoku. */
export default class TechniqueData extends ItemDataModel.mixin(ActivitiesTemplate, ItemDescriptionTemplate) {
  static LOCALIZATION_PREFIXES = ["DND5E.SOURCE"];

  static defineSchema() {
    return this.mergeSchema(super.defineSchema(), {
      rank: new NumberField({ required: true, nullable: false, integer: true, min: 1, max: 6, initial: 1, label: "BNS.Rank" }),
      list: text("BNS.TechniqueList", "hado"),
      activation: text("BNS.Activation", "action"),
      time: text("BNS.CastingTime", "1 Action"),
      range: text("BNS.Range", "60 feet"),
      duration: text("BNS.Duration", "Instant"),
      concentration: flag("BNS.Concentration"),
      chargeable: flag("BNS.Chargeable"),
      forbidden: flag("BNS.Forbidden"),
      scaling: text("BNS.Scaling"),
      ability: text("BNS.TechniqueAbility", "spirit"),
      attack: flag("BNS.SpiritAttack"),
      attacks: new NumberField({ required: true, nullable: false, integer: true, min: 1, initial: 1, label: "BNS.Attacks" }),
      rolls: new NumberField({ required: true, nullable: false, integer: true, min: 1, initial: 1, label: "BNS.DamageRolls" }),
      save: text("BNS.Save"),
      half: flag("BNS.HalfOnSave"),
      damage: text("BNS.Damage"),
      damageType: text("BNS.DamageType"),
      healing: text("BNS.Healing"),
      reduce: text("BNS.Reduction"),
      conditions: new ArrayField(new StringField({ required: true, blank: false }), { label: "BNS.Conditions" }),
      ignoreResistance: flag("BNS.IgnoreResistance"),
      ignoreHierro: flag("BNS.IgnoreHierro"),
      cost: new NumberField({ required: true, nullable: true, integer: true, min: 0, initial: null, label: "BNS.CostOverride" }),
      stars: new ArrayField(new StringField({ required: true, blank: false }), { max: 3, label: "BNS.Stars" }),
      unique: text("BNS.UniqueChange"),
      note: text("BNS.Note")
    });
  }

  static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, { hasEffects: true }, { inplace: false }));

  prepareDerivedData() {
    super.prepareDerivedData();
    this.prepareDescriptionData();
    this.price = R.techniqueCost(this.rank, { stars: this.stars, override: this.cost });
  }

  prepareFinalData() {
    this.prepareFinalActivityData(this.parent.getRollData({ deterministic: true }));
  }

  /** @override */
  get cardProperties() {
    return [
      { type: "text", text: `${_loc("BNS.Rank")} ${this.rank}` },
      { type: "text", text: CONFIG.DND5E.techniqueLists?.[this.list]?.label ?? this.list },
      { type: "text", text: `${this.price} ${_loc("BNS.Reiryoku")}` },
      { type: "text", text: this.time }, { type: "text", text: this.range },
      ...(this.chargeable ? [{ type: "text", text: _loc("BNS.Chargeable") }] : [])
    ];
  }

  async getSheetData(context) {
    context.subtitles = [
      { label: CONFIG.DND5E.techniqueLists?.[this.list]?.label ?? this.list },
      { label: `${_loc("BNS.Rank")} ${this.rank}` }
    ];
    context.parts = ["dnd5e.details-bns-technique", "dnd5e.field-uses"];
    const choice = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.label ?? v]));
    context.bns = {
      lists: choice(CONFIG.DND5E.techniqueLists),
      activations: { action: "Action", bonus: "Bonus Action", reaction: "Reaction", hit: "Part of a hit", special: "Special" },
      abilities: {
        spirit: "Spirit Ability", strdex: "Strength or Dexterity", dex: "Dexterity", dexspirit: "Dexterity or Spirit Ability"
      },
      saves: { "": "—", ...choice(CONFIG.DND5E.abilities) },
      types: { "": "—", ...choice(CONFIG.DND5E.damageTypes) },
      conditions: Object.fromEntries(Object.entries(CONFIG.DND5E.conditionTypes).filter(([, c]) => !c.pseudo).map(([k, c]) => [k, c.name])),
      scalings: { "": "Normal", cero: "Cero (table)" }
    };
  }
}
