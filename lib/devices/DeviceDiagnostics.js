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

// Recognize combinations of protocol terms, never arbitrary names or serial numbers.
const technicalTerms = new Set([
	"actuator",
	"analog",
	"battery",
	"binary",
	"blind",
	"brightness",
	"button",
	"channel",
	"command",
	"contact",
	"control",
	"current",
	"detector",
	"device",
	"digital",
	"dimmer",
	"door",
	"drive",
	"energy",
	"failure",
	"flood",
	"garage",
	"handle",
	"humidity",
	"input",
	"level",
	"light",
	"lock",
	"motion",
	"motor",
	"on",
	"off",
	"open",
	"output",
	"position",
	"power",
	"radio",
	"receiver",
	"relay",
	"remote",
	"roller",
	"rssi",
	"sensor",
	"shutter",
	"signal",
	"smoke",
	"socket",
	"state",
	"status",
	"switch",
	"switching",
	"temperature",
	"text",
	"thermostat",
	"transmitter",
	"value",
	"voltage",
	"water",
	"window",
	"wind",
]);

function technicalKind(value) {
	if (kinds.has(value)) {
		return value;
	}
	if (typeof value !== "string" || !/^[a-zA-Z]{2,48}$/.test(value)) {
		return undefined;
	}
	const words = value
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.toLowerCase()
		.split(" ");
	return words.every(word => technicalTerms.has(word)) ? value : undefined;
}

function describeDevice(info) {
	const spec = info.definition?.deviceType ?? {};
	const type = ["sensor", "actuator"].includes(spec.type) ? spec.type : "unknown";
	const model = ["analog", "text", "digital", "binary", "switch", "switching", "button"].includes(spec.model)
		? spec.model
		: "unknown";
	const kind =
		technicalKind(spec.kind) ??
		technicalKind(info.definition?.kind) ??
		(spec.kind == null && info.definition?.kind == null ? "missing" : "unknown");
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

const buttonNames = new Set(["up", "down", "stop", "on", "off", "toggle", "open", "close"]);

function canTraceButton(parts, value) {
	return (
		buttonNames.has(parts.at(-1)) &&
		parts.slice(0, -2).every(id => diagnosticId(id) !== "unknown") &&
		(Number.isSafeInteger(value) || (typeof value === "string" && /^-?\d{1,6}$/.test(value)))
	);
}

function describeState(common, kind) {
	const channel = common.write ? "control" : "info";
	const state =
		common.role === "button" ? (buttonNames.has(kind) ? kind : "button") : kinds.has(kind) ? kind : "unknown";
	return `${channel}.${state}, role=${common.role}, type=${common.type}${limits(common)}`;
}

function diagnoseValue(config, value) {
	const expected = config.type ?? "number";
	if (typeof value !== expected || (expected === "number" && !Number.isFinite(value))) {
		return `expected ${expected}, received ${value === null ? "null" : typeof value}`;
	}
	if (config.states && !Object.hasOwn(config.states, value)) {
		return `unknown enum value: type=${typeof value}, options=${Object.keys(config.states).length}, expected=${expected}`;
	}
	if ((Number.isFinite(config.min) && value < config.min) || (Number.isFinite(config.max) && value > config.max)) {
		return "value outside configured range";
	}
}

module.exports = { diagnosticId, canTraceButton, describeDevice, describeCapabilities, describeState, diagnoseValue };
