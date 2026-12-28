"use strict";

const { isDeepStrictEqual } = require("node:util");
const { normalizeDeviceDefinition, decodeUnicodeString } = require("../helpers/DeviceDefinitions");
const { getDeviceCapabilities } = require("./DeviceKindCapabilities");
const { diagnosticId, describeCapabilities, describeState, diagnoseValue } = require("./DeviceDiagnostics");
const commonDefines = require("../helpers/CommonDefines");

class SchellenbergDevice {
	constructor(adapter, creationSignal) {
		this.creationSignal = creationSignal;
		this.adapter = adapter;
		this.rawDefinition = null;
		this.normalizedDefinition = null;

		// Info
		this.id = -1;
		this.name = "";
		this.deviceType = "";
		this.designation = "";
	}

	createObject(id, object) {
		this.creationSignal?.throwIfAborted();
		return this.adapter.setObjectNotExistsAsync(id, object);
	}

	async syncCapabilityState(id, object) {
		const state = describeState(object.common, id.split(".").at(-1));
		const result = await this.applyCapabilityState(id, object);
		this.adapter.log.debug(`Device ${diagnosticId(this.id)}: ${result} ${state}`);
	}

	async applyCapabilityState(id, object) {
		this.creationSignal?.throwIfAborted();
		const existing = await this.adapter.getObjectAsync(id);
		if (!existing) {
			await this.createObject(id, object);
			return "created";
		}
		if (existing.type !== "state") {
			return "skipped (object type conflict)";
		}

		// Names, defaults, custom settings and unrelated native fields belong to the existing object.
		const common = {};
		for (const key of ["type", "role", "read", "write", "unit", "min", "max", "step"]) {
			const value = object.common[key];
			if (value !== undefined && value !== existing.common[key]) {
				common[key] = value;
			}
		}

		const states = object.common.states;
		if (states && !isDeepStrictEqual(existing.common.states, states)) {
			this.creationSignal?.throwIfAborted();
			await this.adapter.extendObjectAsync(id, { common: { states: null } });
			common.states = states;
		}

		const patch = {};
		if (Object.keys(common).length) {
			patch.common = common;
		}
		const { commandValue } = object.native;
		if (commandValue != null && commandValue !== existing.native?.commandValue) {
			patch.native = { commandValue };
		}
		if (patch.common || patch.native) {
			this.creationSignal?.throwIfAborted();
			await this.adapter.extendObjectAsync(id, patch);
			return "updated";
		}
		return "unchanged";
	}

	SetDefinition(definition) {
		this.rawDefinition = definition;
		this.normalizedDefinition = normalizeDeviceDefinition(definition, this.adapter.FORBIDDEN_CHARS) ?? definition;
	}

	// Creates all necessery states and channels and writes the values into the DB
	async CreateAndSave(masterPrefix) {
		// Dynamically from device.definition
		const capabilities = getDeviceCapabilities(this.normalizedDefinition);

		let devicePrefix = masterPrefix
			? `${masterPrefix}.${this.id}`
			: `${commonDefines.AdapterDatapointIDs.Devices}.${this.id}`;

		devicePrefix = devicePrefix.replace(this.adapter.FORBIDDEN_CHARS, "");
		this.devicePrefix = devicePrefix;

		// Umlauts are Unicode-escaped and need to be parsed here
		await this.createObject(devicePrefix, {
			type: "channel",
			common: {
				name: decodeUnicodeString(this.name),
			},
			native: {},
		});

		//#region INFO
		let infoPrefix = `${devicePrefix}.${commonDefines.AdapterDatapointIDs.Info}`;
		await this.createObject(infoPrefix, {
			type: "channel",
			common: {
				name: "Device information",
			},
			native: {},
		});

		infoPrefix += ".";

		await this.createObject(infoPrefix + commonDefines.AdapterStateIDs.DeviceName, {
			type: "state",
			common: {
				name: "Device name",
				type: "string",
				role: "info.name",
				read: true,
				write: false,
				def: this.name,
				desc: "Device name",
			},
			native: {},
		});

		await this.createObject(infoPrefix + commonDefines.AdapterStateIDs.Designation, {
			type: "state",
			common: {
				name: "Device designation",
				type: "string",
				role: "text",
				read: true,
				write: false,
				def: this.designation,
				desc: "Device designation",
			},
			native: {},
		});

		await this.createObject(infoPrefix + commonDefines.AdapterStateIDs.TypeClient, {
			type: "state",
			common: {
				name: "Device type client",
				type: "string",
				role: "text",
				read: true,
				write: false,
				def: this.deviceType,
				desc: "Device type client",
			},
			native: {},
		});

		if (capabilities.hasSensor) {
			await this.createSensorState(infoPrefix, capabilities.configObj);
		}

		if (capabilities.hasEnumState) {
			await this.createEnumState(infoPrefix, capabilities.configObj);
		}
		//#endregion

		//#region CONTROL
		if (capabilities.hasWritableStates) {
			let controlPrefix = `${devicePrefix}.${commonDefines.AdapterDatapointIDs.Control}`;

			await this.createObject(controlPrefix, {
				type: "channel",
				common: {
					name: "Device control",
				},
				native: {},
			});

			controlPrefix += ".";

			if (capabilities.hasSwitchingValues) {
				await this.createSwitchStates(controlPrefix);
			}

			if (capabilities.hasLevel) {
				await this.createLevelState(controlPrefix, capabilities.configObj);
			}

			if (capabilities.hasThermostat) {
				await this.createThermostatState(controlPrefix, capabilities.configObj);
			}
		}
		//#endregion

		this.adapter.log.debug(`Device ${diagnosticId(this.id)}: capabilities=[${describeCapabilities(capabilities)}]`);
	}

	async createSwitchStates(statePrefix) {
		if (!this.normalizedDefinition) {
			this.adapter.log.warn(`Device ${diagnosticId(this.id)}: no normalized definition available`);
			return;
		}

		for (const stateDef of this.normalizedDefinition.deviceType.switchingValues) {
			await this.syncCapabilityState(`${statePrefix}${stateDef.name}`, {
				type: "state",
				common: {
					name: stateDef.name,
					type: "boolean",
					role: "button",
					read: false,
					write: true,
					def: false,
				},
				native: {
					commandValue: stateDef.value,
				},
			});
		}
	}

	async createLevelState(statePrefix, levelConfigObj) {
		await this.syncCapabilityState(`${statePrefix}${levelConfigObj.kind}`, {
			type: "state",
			common: {
				name: levelConfigObj.kind,
				desc: levelConfigObj.desc,
				type: "number",
				role: levelConfigObj.role,
				read: true,
				write: true,
				min: levelConfigObj.min,
				max: levelConfigObj.max,
				step: levelConfigObj.step,
				unit: levelConfigObj.unit,
				def: 0,
			},
			native: {},
		});
	}

	async createThermostatState(statePrefix, thermostatConfigObj) {
		await this.syncCapabilityState(`${statePrefix}${thermostatConfigObj.kind}`, {
			type: "state",
			common: {
				name: thermostatConfigObj.kind,
				desc: thermostatConfigObj.desc,
				type: "number",
				role: thermostatConfigObj.role,
				read: true,
				write: true,
				min: thermostatConfigObj.min,
				max: thermostatConfigObj.max,
				step: thermostatConfigObj.step,
				unit: thermostatConfigObj.unit,
			},
			native: {},
		});
	}

	async createSensorState(statePrefix, sensorConfigObj) {
		await this.syncCapabilityState(`${statePrefix}${sensorConfigObj.kind}`, {
			type: "state",
			common: {
				name: sensorConfigObj.kind,
				desc: sensorConfigObj.desc,
				type: "number",
				role: sensorConfigObj.role,
				read: true,
				write: false,
				min: sensorConfigObj.min,
				max: sensorConfigObj.max,
				unit: sensorConfigObj.unit,
				def: 0,
			},
			native: {},
		});
	}

	async createEnumState(statePrefix, enumConfigObj) {
		await this.syncCapabilityState(`${statePrefix}${enumConfigObj.kind}`, {
			type: "state",
			common: {
				name: enumConfigObj.kind,
				desc: enumConfigObj.desc,
				type: enumConfigObj.type,
				role: enumConfigObj.role,
				read: true,
				write: false,
				states: enumConfigObj.states,
			},
			native: {},
		});
	}

	// Only writes changed data into the DB
	async Update() {
		//#region  INFO
		const infoPrefix = `${this.devicePrefix}.${commonDefines.AdapterDatapointIDs.Info}.`;

		await this.adapter.setStateChangedAsync(infoPrefix + commonDefines.AdapterStateIDs.DeviceName, this.name, true);
		await this.adapter.setStateChangedAsync(
			infoPrefix + commonDefines.AdapterStateIDs.Designation,
			this.designation,
			true,
		);
		await this.adapter.setStateChangedAsync(
			infoPrefix + commonDefines.AdapterStateIDs.TypeClient,
			this.deviceType,
			true,
		);
		//#endregion

		this.adapter.log.debug(`Updated device data for device ${diagnosticId(this.id)}`);
	}

	async updateValue(value) {
		// value: Instance of DeviceValue
		if (String(value.deviceID) !== String(this.id)) {
			// This instance does not concern this device
			return;
		}

		const controlPrefix = `${this.devicePrefix}.${commonDefines.AdapterDatapointIDs.Control}.`;
		const infoPrefix = `${this.devicePrefix}.${commonDefines.AdapterDatapointIDs.Info}.`;

		// Dynamisch aus device.normalizedDefinition
		const capabilities = getDeviceCapabilities(this.normalizedDefinition);

		if (capabilities.hasSwitchingValues && !capabilities.hasLevel && !capabilities.hasThermostat) {
			// Button-only devices do not report state changes.
			this.adapter.log.debug(`Device ${diagnosticId(this.id)}: switchingValue update ignored`);
			return;
		}

		if (capabilities.configObj) {
			const issue = diagnoseValue(capabilities.configObj, value.value);
			if (issue) {
				this.adapter.log.debug(`Device ${diagnosticId(this.id)}: ${issue}`);
			}
		}

		if (capabilities.hasLevel || capabilities.hasThermostat) {
			if (Number.isFinite(value.value)) {
				await this.setDeviceStateValue(controlPrefix, capabilities.configObj, value);
			}
		}

		if (capabilities.hasSensor || capabilities.hasEnumState) {
			await this.setDeviceStateValue(infoPrefix, capabilities.configObj, value);
		}
	}

	async setDeviceStateValue(statePrefix, configObj, value) {
		const stateId = `${statePrefix}${configObj.kind}`;
		await this.adapter.setStateAsync(stateId, value.value, true);
		this.adapter.log.debug(`Device ${diagnosticId(this.id)}: state updated`);
	}
}

module.exports = SchellenbergDevice;
