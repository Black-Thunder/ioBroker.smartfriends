"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------
const DeviceValue = require("./DeviceValue");
const { isDeviceId } = require("./DeviceInfo");
class NewDeviceValues {
	constructor(values) {
		this.values = values;
	}
	static fromObject(object) {
		const entries = Array.isArray(object) ? object : [];
		return new NewDeviceValues(
			entries
				.filter(
					entry =>
						isDeviceId(entry?.deviceID) && ["number", "boolean", "string"].includes(typeof entry.value),
				)
				.map(DeviceValue.default.fromObject),
		);
	}
}
exports.default = NewDeviceValues;
