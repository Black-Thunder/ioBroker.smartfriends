const commonDefines = require("../helpers/CommonDefines");
const { decodeUnicodeString } = require("../helpers/DeviceDefinitions");

class SchellenbergMasterDevice {
	constructor(adapter, masterId, name) {
		this.adapter = adapter;
		this.id = masterId;
		this.name = name;
	}

	async createMasterFolder() {
		const masterPrefix = `${commonDefines.AdapterDatapointIDs.Devices}.${this.id.replace(this.adapter.FORBIDDEN_CHARS, "")}`;

		// Umlauts are Unicode-escaped and need to be parsed here
		await this.adapter.setObjectNotExistsAsync(masterPrefix, {
			type: "channel",
			common: { name: decodeUnicodeString(this.name) },
			native: {},
		});
	}
}

exports.SchellenbergMasterDevice = SchellenbergMasterDevice;
