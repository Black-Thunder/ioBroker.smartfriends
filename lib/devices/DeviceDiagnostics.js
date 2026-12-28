"use strict";

const registry = require("./DeviceCapabilityRegistry");

// Never copy gateway objects, option labels or arbitrary identifiers into diagnostics.
const kinds = new Set();
const units = new Set();
for (const group of Object.values(registry)) {
	for (const [key, config] of Object.entries(group)) {
		kinds.add(key);
		if (config.kind) {
			kinds.add(config.kind);
		}
		if (config.unit) {
			units.add(config.unit);
		}
	}
}

function diagnosticId(id) {
	return Number.isSafeInteger(id) || (typeof id === "string" && /^\d{1,15}$/.test(id)) ? id : "unknown";
}

function limits(config) {
	const fields = ["min", "max", "step"]
		.filter(key => Number.isFinite(config[key]))
		.map(key => `${key}=${config[key]}`);
	if (units.has(config.unit)) {
		fields.push(`unit=${config.unit}`);
	}
	return fields.length ? `, ${fields.join(", ")}` : "";
}

function describeDevice(info) {
	const spec = info.definition?.deviceType ?? {};
	const type = ["sensor", "actuator"].includes(spec.type) ? spec.type : "unknown";
	const model = ["analog", "text"].includes(spec.model) ? spec.model : "unknown";
	const kind = kinds.has(spec.kind) ? spec.kind : "unknown";
	const options = Array.isArray(spec.textOptions) ? spec.textOptions : [];
	const types = [...new Set(options.map(option => typeof option?.value))];
	const buttons = Array.isArray(spec.switchingValues) ? spec.switchingValues.length : 0;
	return `Device ${diagnosticId(info.deviceID)}: master=${diagnosticId(info.masterDeviceID || info.deviceID)}, type=${type}, model=${model}, kind=${kind}${limits(spec)}, switchingValues=${buttons}, textOptions=${options.length}, enumTypes=[${types.join(",")}]`;
}

function describeCapabilities(capabilities) {
	return ["Level", "Thermostat", "Sensor", "EnumState", "SwitchingValues"]
		.filter(key => capabilities[`has${key}`])
		.join(", ");
}

function describeState(common, kind) {
	const channel = common.write ? "control" : "info";
	const state = common.role === "button" ? "button" : kinds.has(kind) ? kind : "unknown";
	return `${channel}.${state}, role=${common.role}, type=${common.type}${limits(common)}`;
}

function diagnoseValue(config, value) {
	const expected = config.type ?? "number";
	if (typeof value !== expected || (expected === "number" && !Number.isFinite(value))) {
		return `expected ${expected}, received ${value === null ? "null" : typeof value}`;
	}
	if (config.states && !Object.hasOwn(config.states, value)) {
		return "unknown enum value";
	}
	if ((Number.isFinite(config.min) && value < config.min) || (Number.isFinite(config.max) && value > config.max)) {
		return "value outside configured range";
	}
}

module.exports = { diagnosticId, describeDevice, describeCapabilities, describeState, diagnoseValue };
