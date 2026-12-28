"use strict";

const registry = require("./DeviceCapabilityRegistry");

// Never copy gateway objects, option labels or arbitrary identifiers into diagnostics.
const kinds = new Set();
const units = new Set(["lx", "lqi", "W", "kWh", "K", "dBm"]);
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

// Only accept compact protocol identifiers from dedicated metadata fields.
function token(value, pattern = /^[A-Za-z][A-Za-z0-9_]{0,47}$/) {
	if (value == null || value === "") {
		return "missing";
	}
	if (typeof value !== "string" || value.length > 67 || /[\r\n]/.test(value)) {
		return "unknown";
	}
	const text = value.replace(/^\$\{([^{}]+)\}$/, "$1").trim();
	if (!text) {
		return "missing";
	}
	if (/\d{6}|^[a-f0-9]{12,}$|(?:password|secret|token|sessionid|apikey)/i.test(text)) {
		return "unknown";
	}
	return pattern.test(text) ? text : "unknown";
}

const clientPattern = /^(?:[A-Za-z][A-Za-z0-9_]{0,39}(?:[ -]\d{1,3}[A-Za-z]{0,4})?|\d{1,2}\.\d{1,2})$/;
const optionPattern = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+){0,4}$/;

function describeOption(option) {
	const name = option?.name;
	const value = option?.value;
	let label = "unknown";
	if (name === "<>") {
		label = "toggle";
	} else if (typeof name === "string" && name.startsWith("${") && name.endsWith("}")) {
		label = token(name, optionPattern);
	} else if (typeof name === "string" && buttonNames.has(name.toLowerCase())) {
		label = name;
	}
	if (label === "unknown" || label === "missing") {
		return `${label}:<${typeof value}>`;
	}
	if (typeof value === "boolean" || (Number.isSafeInteger(value) && Math.abs(value) <= 65535)) {
		return `${label}:${value}`;
	}
	if (typeof value === "string" && /^-?\d{1,5}$/.test(value)) {
		return `${label}:"${value}"`;
	}
	return `${label}:<${typeof value}>`;
}

function describeDevice(info) {
	const definition = info.definition;
	const spec = definition?.deviceType ?? {};
	const kind = token(spec.kind || definition?.kind);
	const fields = [
		`master=${diagnosticId(info.masterDeviceID || info.deviceID)}`,
		`designation=${token(info.deviceDesignation)}`,
		`client=${token(info.deviceTypClient || definition?.deviceTypClient, clientPattern)}`,
		`server=${token(definition?.deviceTypServer || info.deviceTypServer)}`,
		`type=${token(spec.type || definition?.type)}`,
		`model=${token(spec.model)}`,
		`kind=${kind}${limits(spec)}`,
	];
	if (
		["astroFunction", "notification"].includes(spec.kind) ||
		["${ZwaveController}", "${ServerStatus}"].includes(info.deviceDesignation)
	) {
		fields.push("category=gatewayFunction");
	}
	if (spec.kind && definition?.kind && definition.kind !== spec.kind) {
		fields.push(`definitionKind=${token(definition.kind)}`);
	}
	if (spec.representation) {
		fields.push(`representation=${token(spec.representation)}`);
	}
	if (info.radioStandard != null) {
		fields.push(`radio=${token(info.radioStandard)}`);
	}
	if (typeof info.firstLevel === "boolean") {
		fields.push(`firstLevel=${info.firstLevel}`);
	}
	if (Number.isFinite(spec.precision)) {
		fields.push(`precision=${spec.precision}`);
	}
	if (!units.has(spec.unit) && units.has(definition?.unit)) {
		fields.push(`unit=${definition.unit}`);
	}
	for (const key of ["analogValueMin", "analogValueMax"]) {
		if (Number.isFinite(definition?.[key])) {
			fields.push(`${key}=${definition[key]}`);
		}
	}
	for (const key of ["valueOptions", "switchingValues", "textOptions"]) {
		if (Array.isArray(spec[key]) && spec[key].length) {
			fields.push(`${key}=${spec[key].length}`);
		}
	}
	if (Array.isArray(spec.textOptions) && spec.textOptions.length) {
		fields.push(`enumTypes=[${[...new Set(spec.textOptions.map(entry => typeof entry?.value))].join(",")}]`);
	}
	if (Number.isSafeInteger(definition?.filteredTextOptions) && definition.filteredTextOptions > 0) {
		fields.push(`filteredTextOptions=${definition.filteredTextOptions}`);
	}
	if (Number.isSafeInteger(definition?.filteredSwitchingValues) && definition.filteredSwitchingValues > 0) {
		fields.push(`filteredSwitchingValues=${definition.filteredSwitchingValues}`);
	}
	const prefix = `Device ${diagnosticId(info.deviceID)}: `;
	const lines = [prefix + fields.join(", ")];
	for (const key of ["switchingValues", "textOptions"]) {
		const entries = spec[key];
		if (!Array.isArray(entries) || !entries.length) {
			continue;
		}
		const items = entries.slice(0, 12).map(describeOption);
		if (entries.length > items.length) {
			items.push(`+${entries.length - items.length} more`);
		}
		lines.push(`${prefix}${key}=[${items.join(", ")}]`);
	}
	return lines;
}

function describeSkip(info) {
	const spec = info.definition?.deviceType;
	if (!spec) {
		return "no definition found";
	}
	if (spec.type === "sensor" && spec.model === "text") {
		return "no supported capability (text sensor without usable named options)";
	}
	if (spec.type === "actuator") {
		return "no supported capability (no matching actuator mapping or switching values)";
	}
	return "no supported capability (unmapped type, model or kind)";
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

module.exports = {
	diagnosticId,
	canTraceButton,
	describeDevice,
	describeSkip,
	describeCapabilities,
	describeState,
	diagnoseValue,
};
