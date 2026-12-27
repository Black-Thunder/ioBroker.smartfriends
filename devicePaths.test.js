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
			setObjectNotExistsAsync: async (id, obj) => {
				if (!objects.has(id)) {
					objects.set(id, structuredClone(obj));
				}
			},
			extendObjectAsync: sinon.spy(async (id, patch) => {
				const obj = objects.get(id);
				const states = patch.common?.states;
				const previous = obj.common.states;
				Object.assign(obj.common, patch.common);
				if (states) {
					obj.common.states = { ...previous, ...states };
				}
				Object.assign(obj.native, patch.native);
			}),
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

	it("refreshes only changed capability fields and uses the new button command", async () => {
		const { bridge, commands, objects, write, send } = setup();
		const info = { deviceID: 2, masterDeviceID: 1, deviceName: "Drive", deviceDesignation: "Drive" };
		const sync = () =>
			bridge.processAllNewDeviceInfos({ newDeviceInfos: { values: [info] } }, new AbortController().signal);
		await sync();
		const level = "devices.1.2.control.position";
		const button = "devices.1.2.control.stop";
		const obj = objects.get(level);
		const custom = { "history.0": { enabled: true } };
		Object.assign(obj.common, { name: "My blind", custom, role: "level", unit: "old", write: false });
		objects.get(button).native.extra = 42;
		Object.assign(bridge.deviceDefinitions[0].deviceType, {
			min: 2,
			max: 98,
			step: 2,
			switchingValues: [{ name: "stop", value: 7 }],
		});
		await sync();
		const extend = commands.adapter.extendObjectAsync;
		assert.deepEqual(extend.args, [
			[button, { native: { commandValue: 7 } }],
			[level, { common: { role: "level.blind", unit: "%", write: true, min: 2, max: 98, step: 2 } }],
		]);
		assert.equal(obj.common.name, "My blind");
		assert.deepEqual(obj.common.custom, custom);
		assert.equal(objects.get(button).native.extra, 42);
		await sync();
		sinon.assert.calledTwice(extend);
		sinon.assert.notCalled(write);
		await commands.handleStateChange(`smartfriends.0.${button}`, { val: true, ack: false });
		sinon.assert.calledOnceWithExactly(send, sinon.match({ deviceID: "2", value: 7 }));
	});

	it("clears obsolete enum keys before replacement and ignores option order", async () => {
		const { bridge, commands, objects, write } = setup();
		const sync = textOptions =>
			bridge.deviceManager.createDevice({
				id: 3,
				name: "Sensor",
				definition: { deviceType: { type: "sensor", model: "text", textOptions } },
			});
		await sync([
			{ name: "old", value: 1 },
			{ name: "off", value: 0 },
		]);
		const options = [
			{ name: "on", value: true },
			{ name: "off", value: false },
		];
		await sync(options);
		const id = "devices.3.info.genericEnum";
		const states = { true: "on", false: "off" };
		assert.deepEqual(commands.adapter.extendObjectAsync.args, [
			[id, { common: { states: null } }],
			[id, { common: { type: "boolean", states } }],
		]);
		assert.deepEqual(objects.get(id).common.states, states);
		await sync(options.reverse());
		sinon.assert.calledTwice(commands.adapter.extendObjectAsync);
		sinon.assert.notCalled(write);
	});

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
