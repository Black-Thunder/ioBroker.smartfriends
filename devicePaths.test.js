"use strict";

const assert = require("node:assert/strict");
const sinon = require("sinon");
const { SchellenbergBridge } = require("./lib/SchellenbergBridge");
const DeviceManager = require("./lib/devices/DeviceManager");

describe("Device paths", () => {
	function setup() {
		const objects = new Map();
		const write = sinon.spy();
		const send = sinon.stub().resolves();
		const adapter = {
			namespace: "smartfriends.0",
			config: {},
			FORBIDDEN_CHARS: /\s/g,
			log: { debug: sinon.spy(), info: sinon.spy(), warn: sinon.spy(), error: sinon.spy() },
			setObjectNotExistsAsync: async (id, obj) => objects.set(id, obj),
			getObjectAsync: async id => objects.get(id.replace("smartfriends.0.", "")),
			setStateAsync: write,
			setStateChangedAsync: write,
		};
		const bridge = new SchellenbergBridge(adapter, {});
		bridge.deviceDefinitions = [
			{
				deviceDesignation: "Drive",
				deviceType: { kind: "position", switchingValues: [{ name: "stop", value: 0 }] },
			},
			{ deviceDesignation: "Sensor", deviceType: { type: "sensor", model: "analog", kind: "thermometer" } },
		];
		// main.js routes commands through a separate manager.
		const commands = new DeviceManager(adapter);
		commands.setBridge({ sendAndReceiveCommand: send });
		return { bridge, commands, objects, send, write };
	}

	for (const [masterDeviceID, prefix] of [
		[undefined, "devices.2.2"],
		[2, "devices.2.2"],
		[1, "devices.1.2"],
	]) {
		it(`uses the discovered path for masterDeviceID=${masterDeviceID}`, async () => {
			const { bridge, commands, objects, send, write } = setup();
			const info = { deviceID: 2, masterDeviceID, deviceName: "Drive", deviceDesignation: "Drive" };
			await bridge.processAllNewDeviceInfos({ newDeviceInfos: { values: [info] } }, new AbortController().signal);
			const id = `${prefix}.control.position`;
			assert.ok(objects.has(id));
			assert.ok(!objects.has("devices.2.control.position"));
			await commands.handleStateChange(`smartfriends.0.${id}`, { val: 60, ack: false });
			sinon.assert.calledOnceWithExactly(send, sinon.match({ deviceID: "2", value: 60 }));
			sinon.assert.notCalled(write);
			await bridge.handleDeviceValue({ deviceID: 2, masterDeviceID, value: 58 });
			sinon.assert.calledOnceWithExactly(write, id, 58, true);
			await bridge.deviceManager.updateDevice(2, { name: "Updated" });
			sinon.assert.calledWithExactly(write, `${prefix}.info.deviceName`, "Updated", true);
			assert.ok(write.args.every(([path]) => objects.has(path)));
		});
	}

	it("keeps sensor feedback under the discovered master when the update omits it", async () => {
		const { bridge, objects, write } = setup();
		const info = { deviceID: 3, masterDeviceID: 1, deviceName: "Sensor", deviceDesignation: "Sensor" };
		await bridge.processAllNewDeviceInfos({ newDeviceInfos: { values: [info] } }, new AbortController().signal);
		assert.ok(objects.has("devices.1.3.info.thermometer"));
		await bridge.handleDeviceValue({ deviceID: 3, value: 19 });
		sinon.assert.calledOnceWithExactly(write, "devices.1.3.info.thermometer", 19, true);
	});

	it("ignores foreign namespaces and malformed control paths", async () => {
		const { commands, send, write } = setup();
		commands.adapter.getObjectAsync = sinon.stub().resolves({ common: { type: "number" } });
		for (const id of [
			"smartfriends.1.devices.2.control.position",
			"smartfriends.0.devices.2.info.position",
			"smartfriends.0.devices.1..control.position",
			"smartfriends.0.devices.1.2.3.control.position",
		]) {
			await commands.handleStateChange(id, { val: 60, ack: false });
		}
		sinon.assert.notCalled(send);
		sinon.assert.notCalled(write);
	});

	it("routes flat controls to the device and keeps feedback on the flat path", async () => {
		const { bridge, commands, objects, send, write } = setup();
		await bridge.deviceManager.createDevice({ id: 2, name: "Drive", definition: bridge.deviceDefinitions[0] });
		const id = "devices.2.control.position";
		assert.ok(objects.has(id));
		await commands.handleStateChange(`smartfriends.0.${id}`, { val: 60, ack: false });
		sinon.assert.calledOnceWithExactly(send, sinon.match({ deviceID: "2", value: 60 }));
		sinon.assert.notCalled(write);
		await bridge.handleDeviceValue({ deviceID: 2, value: 58 });
		sinon.assert.calledOnceWithExactly(write, id, 58, true);
		const button = "smartfriends.0.devices.2.control.stop";
		await commands.handleStateChange(button, { val: true, ack: false });
		sinon.assert.calledWithExactly(send, sinon.match({ deviceID: "2", value: 0 }));
		sinon.assert.calledWithExactly(write, button, false, true);
	});
});
