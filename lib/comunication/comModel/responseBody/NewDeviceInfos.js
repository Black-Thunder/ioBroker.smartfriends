"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------
const DeviceInfo = require("./DeviceInfo");
class NewDeviceInfos {
	constructor(values) {
		this.values = values;
	}
	static fromObject(object) {
		const entries = Array.isArray(object) ? object : [];
		return new NewDeviceInfos(entries.filter(DeviceInfo.default.isValid).map(DeviceInfo.default.fromObject));
	}
}
exports.default = NewDeviceInfos;
