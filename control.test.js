"use strict";

const assert = require("node:assert/strict");
const sinon = require("sinon");
const DeviceManager = require("./lib/devices/DeviceManager");

describe("Control acknowledgements", () => {
	async function setup(kind) {
		const objects = new Map();
		const write = sinon.spy();
		const send = sinon.stub().resolves();
		const manager = new DeviceManager({
			namespace: "smartfriends.0",
			FORBIDDEN_CHARS: /[\s]/g,
			log: { debug: sinon.spy(), warn: sinon.spy(), error: sinon.spy() },
			setObjectNotExistsAsync: async (id, obj) => objects.set(id, obj),
			getObjectAsync: async id => objects.get(id.replace("smartfriends.0.", "")),
			setStateAsync: write,
			setStateChangedAsync: write,
		});
		manager.setBridge({ sendAndReceiveCommand: send });
		const device = await manager.createDevice({
			id: 2,
			name: "Actuator",
			masterPrefix: "devices.1",
			definition: {
				deviceType: {
					type: "actuator",
					model: "analog",
					kind,
					switchingValues: kind === "position" ? [{ name: "stop", value: 0 }] : [],
				},
			},
		});
		return { manager, device, send, write };
	}

	for (const [kind, control, requested, reported] of [
		["position", "position", 60, 58],
		["brightness", "brightness", 0, 0],
		["thermostat", "targetTemperature", 21.5, 21],
	]) {
		it(`acknowledges ${control} only with gateway feedback`, async () => {
			const { manager, device, send, write } = await setup(kind);
			const id = `devices.1.2.control.${control}`;
			await manager.handleStateChange(`smartfriends.0.${id}`, { val: requested, ack: false });
			sinon.assert.calledOnceWithExactly(send, sinon.match({ deviceID: "2", value: requested }));
			sinon.assert.notCalled(write);
			await device.updateValue({ masterDeviceID: 1, deviceID: 2, value: false });
			sinon.assert.notCalled(write);
			await device.updateValue({ masterDeviceID: 1, deviceID: 2, value: reported });
			sinon.assert.calledOnceWithExactly(write, id, reported, true);
		});
	}

	const button = "smartfriends.0.devices.1.2.control.stop";
	it("only sends a button command for an unacknowledged true", async () => {
		const { manager, send, write } = await setup("position");
		for (const val of [false, 1, null]) {
			await manager.handleStateChange(button, { val, ack: false });
		}
		await manager.handleStateChange(button, { val: true, ack: true });
		sinon.assert.notCalled(send);
		sinon.assert.notCalled(write);
		await manager.handleStateChange(button, { val: true, ack: false });
		sinon.assert.calledOnceWithExactly(send, sinon.match({ value: 0 }));
		sinon.assert.calledOnceWithExactly(write, button, false, true);
	});

	it("does not reset a button when disconnected or when sending fails", async () => {
		const { manager, send, write } = await setup("position");
		send.onFirstCall().returns(undefined);
		send.onSecondCall().rejects(new Error("timeout"));
		await manager.handleStateChange(button, { val: true, ack: false });
		await manager.handleStateChange(button, { val: true, ack: false });
		sinon.assert.calledTwice(send);
		assert.equal(write.callCount, 0);
	});
});
