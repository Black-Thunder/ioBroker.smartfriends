const { diagnosticId, canTraceButton } = require("./DeviceDiagnostics");
const SchellenbergDevice = require("./SchellenbergDevice");
const commonDefines = require("../helpers/CommonDefines");
const commandFactory = require("../comunication/CommandFactory");

class DeviceManager {
	constructor(adapter) {
		this.adapter = adapter;
		this.devices = new Map();
		this.log = adapter.log;
		this.bridge = null;
	}

	setBridge(bridge) {
		this.bridge = bridge;
	}

	async createDevice(deviceInfo) {
		try {
			const device = new SchellenbergDevice(this.adapter, deviceInfo.signal);

			// Set raw data
			device.id = deviceInfo.id;
			device.name = deviceInfo.name;
			device.deviceType = deviceInfo.deviceType;
			device.designation = deviceInfo.designation;

			// Set normalized definition
			device.SetDefinition(deviceInfo.definition);

			// Create and save device states
			await device.CreateAndSave(deviceInfo.masterPrefix);

			deviceInfo.signal?.throwIfAborted();
			this.devices.set(String(deviceInfo.id), device);
			return device;
		} catch (error) {
			if (!deviceInfo.signal?.aborted) {
				this.log.error(`Failed to create device ${diagnosticId(deviceInfo.id)}. Check ioBroker object access.`);
			}
			throw error;
		}
	}

	getDevice(id) {
		return this.devices.get(String(id));
	}

	getAllDevices() {
		return Array.from(this.devices.values());
	}

	async updateDevice(id, data) {
		const device = this.getDevice(id);
		if (device) {
			Object.assign(device, data);
			await device.Update();
			this.log.debug(`Device updated: ${diagnosticId(id)}`);
		} else {
			this.log.warn(`Device not found for update: ${diagnosticId(id)}`);
		}
	}

	async deleteDevice(id) {
		const device = this.getDevice(id);
		if (device) {
			await device.Delete();
			this.devices.delete(String(id));
			this.log.debug(`Device deleted: ${diagnosticId(id)}`);
		}
	}

	async handleStateChange(id, state) {
		try {
			if (!state || state.ack) {
				return;
			}

			const devicePrefix = `${this.adapter.namespace}.${commonDefines.AdapterDatapointIDs.Devices}.`;
			if (!id.startsWith(devicePrefix)) {
				return;
			}

			const parts = id.slice(devicePrefix.length).split(".");
			// Both <device>.control.<state> and <master>.<device>.control.<state> target the ID before control.
			if (
				(parts.length !== 3 && parts.length !== 4) ||
				parts.at(-2) !== commonDefines.AdapterDatapointIDs.Control ||
				parts.includes("")
			) {
				this.adapter.log.warn("Invalid control state path.");
				return;
			}
			const childId = parts.at(-3);

			const obj = await this.adapter.getObjectAsync(id);

			const isButton = obj?.common?.role === "button" && obj.common.type === "boolean";
			if (isButton ? state.val !== true : obj?.common?.type !== "number" || !Number.isFinite(state.val)) {
				return;
			}

			const commandValue = isButton ? obj.native?.commandValue : state.val;

			if (commandValue == null) {
				this.adapter.log.warn(`Device ${diagnosticId(childId)}: missing button command.`);
				return;
			}

			const traceButton = isButton && canTraceButton(parts, commandValue);
			if (traceButton) {
				this.adapter.log.debug(`Control triggered: device=${childId}, command=${commandValue} (state=${id})`);
			} else {
				this.adapter.log.debug(
					`Device ${diagnosticId(childId)}: ${isButton ? "button" : "numeric"} control requested.`,
				);
			}

			await this.sendDeviceCommand(childId, commandValue, traceButton);

			// Numeric controls are acknowledged only by gateway value updates.
			if (isButton) {
				await this.adapter.setStateChangedAsync(id, false, true);
			}
		} catch {
			this.log.error("Gateway command failed.");
		}
	}

	async sendDeviceCommand(deviceId, value, traceButton = false) {
		try {
			if (!this.bridge) {
				throw new Error("Bridge not initialized");
			}

			if (traceButton) {
				this.log.debug(`Sending value '${value}' to device ${deviceId}...`);
			}
			const pending = this.bridge.sendAndReceiveCommand(
				commandFactory.default.createSetDeviceValueCmd(deviceId, value),
			);
			if (!pending) {
				throw new Error("Gateway did not accept the command");
			}
			await pending;
		} catch (error) {
			throw new Error("Gateway command failed.", { cause: error });
		}
	}

	updateDeviceValue(deviceValue) {
		const device = this.getDevice(deviceValue.deviceID);
		if (!device) {
			this.adapter.log.debug(
				`Received value for unknown device ${diagnosticId(deviceValue.deviceID)}, ignoring.`,
			);
			return;
		}

		return device.updateValue(deviceValue);
	}
}

module.exports = DeviceManager;
