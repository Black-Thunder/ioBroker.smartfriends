"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------

function isDeviceId(id) {
	return Number.isSafeInteger(id) || (typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id));
}
exports.isDeviceId = isDeviceId;

class DeviceInfo {
	static isValid(info) {
		return (
			isDeviceId(info?.deviceID) &&
			(info.masterDeviceID == null || isDeviceId(info.masterDeviceID)) &&
			typeof info.deviceName === "string" &&
			info.deviceName.trim().length > 0 &&
			typeof info.deviceDesignation === "string" &&
			info.deviceDesignation.trim().length > 0 &&
			(info.masterDeviceName == null || typeof info.masterDeviceName === "string")
		);
	}

	constructor(
		deviceID,
		deviceName,
		masterDeviceID,
		masterDeviceName,
		manufacture,
		deviceDesignation,
		deviceTypClient,
		firstLevel,
		deviceTypServer,
		radioStandard,
	) {
		this.deviceID = deviceID;
		this.deviceName = deviceName;
		this.masterDeviceID = masterDeviceID;
		this.masterDeviceName = masterDeviceName;
		this.manufacture = manufacture;
		this.deviceDesignation = deviceDesignation;
		this.deviceTypClient = deviceTypClient;
		this.firstLevel = firstLevel;
		this.deviceTypServer = deviceTypServer;
		this.radioStandard = radioStandard;
	}
	static fromObject(object) {
		return new DeviceInfo(
			object.deviceID,
			object.deviceName,
			object.masterDeviceID,
			object.masterDeviceName,
			object.manufacture,
			object.deviceDesignation,
			object.deviceTypClient,
			object.firstLevel,
			object.deviceTypServer,
			object.radioStandard,
		);
	}
}
exports.default = DeviceInfo;
