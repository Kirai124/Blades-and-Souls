/**
 * Mixin used to add system flags enforcement to types.
 * @template {foundry.abstract.Document} T
 * @param {typeof T} Base  The base document class to wrap.
 * @returns {typeof SystemFlags}
 * @mixin
 */
export default function SystemFlagsMixin(Base) {
  class SystemFlags extends Base {
    /**
     * Get the data model that represents system flags.
     * @type {typeof DataModel|null}
     * @abstract
     */
    get _systemFlagsDataModel() {
      return null;
    }

    /* -------------------------------------------- */

    /** @inheritDoc */
    prepareData() {
      super.prepareData();
      if ( !this._systemFlagsDataModel ) return;

      // Prefer the Blades and Souls namespace. Fall back to legacy dnd5e flags so
      // documents created before the standalone namespace migration remain readable.
      const source = this._source.flags?.["blades-and-souls"] ?? this._source.flags?.dnd5e;
      if ( source ) {
        this.flags["blades-and-souls"] = new this._systemFlagsDataModel(source, { parent: this });
      }
    }

    /* -------------------------------------------- */

    /** @inheritDoc */
    async setFlag(scope, key, value) {
      if ( (scope === "blades-and-souls") && this._systemFlagsDataModel ) {
        let diff;
        const changes = foundry.utils.expandObject({ [key]: value });
        if ( this.flags["blades-and-souls"] ) {
          diff = this.flags["blades-and-souls"].updateSource(changes, { dryRun: true });
        }
        else diff = new this._systemFlagsDataModel(changes, { parent: this }).toObject();
        return this.update({ flags: { "blades-and-souls": diff } });
      }
      return super.setFlag(scope, key, value);
    }
  }
  return SystemFlags;
}
