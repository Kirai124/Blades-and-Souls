import { simplifyBonus } from "../../utils.mjs";
import AdvancementFlow from "./advancement-flow-v2.mjs";

/**
 * Inline application that presents hit points selection upon level up.
 */
export default class HitPointsFlow extends AdvancementFlow {

  /** @override */
  static PARTS = {
    ...super.PARTS,
    content: {
      template: "systems/blades-and-souls/templates/advancement/hit-points-flow.hbs"
    }
  };

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareContext(options) {
    const hp = this.advancement.actor.system.attributes.hp;
    const abilityId = CONFIG.DND5E.defaultAbilities.hitPoints || "con";
    const mod = this.advancement.actor.system.abilities[abilityId]?.mod ?? 0;
    const bonus = simplifyBonus(hp.bonuses?.level ?? "", this.advancement.actor.getRollData());

    return {
      ...await super._prepareContext(options),
      hp: {
        bonus,
        max: this.advancement.hitDieValue,
        modifier: {
          label: CONFIG.DND5E.abilities[abilityId]?.abbreviation ?? "",
          value: mod
        },
        previous: Object.keys(this.advancement.value).reduce((total, level) => {
          if ( parseInt(level) === this.level ) return total;
          return total + Math.max(this.advancement.valueForLevel(parseInt(level)) + mod, 1) + bonus;
        }, (this.level > 1) && this.advancement.item.isOriginalClass ? this.advancement.hitDieValue : 0),
        total: hp.max
      },
      hitDie: this.advancement.hitDie,
      isFirstClassLevel: (this.level === 1) && this.advancement.item.isOriginalClass
    };
  }

  /* -------------------------------------------- */
  /*  Form Handling                               */
  /* -------------------------------------------- */

  /** @override */
  async _handleForm(event, form, formData) {
    // Nothing to choose: every level gives the maximum of the Hit Die.
  }
}
