"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------

function isDefinition(definition) {
	const type = definition?.deviceType;
	return (
		typeof definition?.deviceDesignation === "string" &&
		definition.deviceDesignation.trim().length > 0 &&
		(definition.kind == null || typeof definition.kind === "string") &&
		type &&
		typeof type === "object" &&
		!Array.isArray(type) &&
		(typeof type.kind === "string" || typeof type.type === "string" || Array.isArray(type.switchingValues))
	);
}

function normalizeDefinition(definition) {
	const deviceType = { ...definition.deviceType };
	for (const key of ["switchingValues", "textOptions"]) {
		if (Array.isArray(deviceType[key])) {
			deviceType[key] = deviceType[key].filter(
				entry => entry && typeof entry === "object" && !Array.isArray(entry),
			);
		}
	}
	return {
		...definition,
		deviceType,
		filteredTextOptions: Array.isArray(deviceType.textOptions)
			? definition.deviceType.textOptions.length - deviceType.textOptions.length
			: 0,
		filteredSwitchingValues: Array.isArray(deviceType.switchingValues)
			? definition.deviceType.switchingValues.length - deviceType.switchingValues.length
			: 0,
	};
}

class NewCompatibilityConfiguration {
	constructor(compatibilityConfigurationVersion, compatibleRadioStandards = []) {
		this.compatibilityConfigurationVersion = compatibilityConfigurationVersion;
		this.compatibleRadioStandards = compatibleRadioStandards;
	}

	static fromObject(object) {
		const standards = Array.isArray(object?.compatibleRadioStandards) ? object.compatibleRadioStandards : [];
		return new NewCompatibilityConfiguration(
			object?.compatibilityConfigurationVersion,
			standards
				.filter(standard => Array.isArray(standard?.compatibleDevices))
				.map(standard => ({
					...standard,
					compatibleDevices: standard.compatibleDevices.filter(isDefinition).map(normalizeDefinition),
				})),
		);
	}
}
exports.default = NewCompatibilityConfiguration;
