"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------
//Wrapper for Response answers
//--------------------------------------------------
const JSONHelper = require("../JSONHelper.js");
const NewCompatibilityConfiguration = require("./NewCompatibilityConfiguration.js");
const NewDeviceInfos = require("./NewDeviceInfos.js");
const NewDeviceValues = require("./NewDeviceValues.js");
const NewLanguageTranslation = require("./NewLanguageTranslation.js");
class AllNewDeviceInfos {
	constructor(
		currentTimestamp,
		newCompatibilityConfiguration,
		newDeviceInfos,
		newDeviceValues,
		newLanguageTranslation,
	) {
		this.emptyInventory = false;
		this.currentTimestamp = currentTimestamp;
		this.newCompatibilityConfiguration = newCompatibilityConfiguration;
		this.newDeviceInfos = newDeviceInfos;
		this.newDeviceValues = newDeviceValues;
		this.newLanguageTranslations = newLanguageTranslation;
	}
	static fromObject(object) {
		if (!object || typeof object !== "object" || Array.isArray(object)) {
			throw new Error("Invalid gateway inventory");
		}
		const parsed = new AllNewDeviceInfos(
			JSONHelper.default.stringToDate(object.currentTimestamp),
			NewCompatibilityConfiguration.default.fromObject(object.newCompatibilityConfiguration),
			NewDeviceInfos.default.fromObject(object.newDeviceInfos),
			NewDeviceValues.default.fromObject(object.newDeviceValues),
			NewLanguageTranslation.default.fromObject(object.newLanguageTranslation),
		);
		// Filtering broken entries must not turn a malformed inventory into a valid empty one.
		parsed.emptyInventory = Array.isArray(object.newDeviceInfos) && object.newDeviceInfos.length === 0;
		return parsed;
	}
}
exports.default = AllNewDeviceInfos;
