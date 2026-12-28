import ItemDataModel from "../abstract/item-data-model.mjs";
import AdvancementTemplate from "./templates/advancement.mjs";
import ItemDescriptionTemplate from "./templates/item-description.mjs";

const { BooleanField, StringField } = foundry.data.fields;

/**
 * The Sleeping Soul: the second race of a hybrid. It gives nothing before it awakens.
 */
export default class SubraceData extends ItemDataModel.mixin(AdvancementTemplate, ItemDescriptionTemplate) {
  static LOCALIZATION_PREFIXES = ["DND5E.SOURCE"];

  static defineSchema() {
    return this.mergeSchema(super.defineSchema(), {
      parentRace: new StringField({ required: true, nullable: false, initial: "", label: "BNS.SecondRace" }),
      requirements: new StringField({ required: true, nullable: false, initial: "", label: "BNS.Requirements" }),
      awakened: new BooleanField({ required: true, nullable: false, initial: false, label: "BNS.Awakened" }),
      tags: new StringField({ required: true, nullable: false, initial: "", label: "BNS.Tags" })
    });
  }

  static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, {
    hasEffects: true
  }, { inplace: false }));

  prepareDerivedData() {
    super.prepareDerivedData();
    this.prepareDescriptionData();
  }

  get cardProperties() {
    const properties = [];
    if ( this.parentRace ) properties.push({ type: "text", text: `${_loc("BNS.SecondRace")}: ${this.parentRace}` });
    if ( this.requirements ) properties.push({ type: "text", text: this.requirements });
    return properties;
  }

  async getSheetData(context) {
    context.subtitles = [{ label: _loc(CONFIG.Item.typeLabels.subrace) }];
    context.singleDescription = true;
    context.parts = ["dnd5e.details-bns-soul"];
  }
}
