"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const tls = require("node:tls");
const sinon = require("sinon");
const { afterEach, describe, it } = require("mocha");
const { SchellenbergBridge } = require("./lib/SchellenbergBridge");
const commands = require("./lib/comunication/CommandFactory").default;
const dates = require("./lib/comunication/comModel/JSONHelper").default;

const inventory = {
	newDeviceInfos: [],
	newDeviceValues: [],
	newCompatibilityConfiguration: { compatibleRadioStandards: [] },
	newLanguageTranslation: {},
};

function gateway(replies, loginError = 0, inventoryUpdates = "") {
	const sockets = [];
	const requests = [];
	const states = [];
	const logs = [];
	const timers = new Map();
	const intervals = new Set();
	const log = message => logs.push(message);
	const adapter = {
		config: {},
		log: { debug: log, info: log, warn: log, error: log },
		getObjectAsync: async () => null,
		setAdapterConnectionState: async state => states.push(state),
		setStateAsync: async () => {},
		setTimeout(callback, delay) {
			timers.set(callback, delay);
			return callback;
		},
		clearTimeout: callback => timers.delete(callback),
		setInterval(callback) {
			intervals.add(callback);
			return callback;
		},
		clearInterval: callback => intervals.delete(callback),
	};
	const bridge = new SchellenbergBridge(adapter, { login: "test", password: "fixture" });
	const connect = sinon.stub();
	sinon.replace(tls, "connect", connect);
	connect.callsFake((_options, connected) => {
		const transport = Object.assign(new EventEmitter(), {
			authorized: true,
			setEncoding() {},
			destroy: sinon.spy(),
			write(chunk) {
				if (chunk === "\n") {
					return;
				}
				const request = JSON.parse(chunk);
				let reply;
				if (request.command === "helo") {
					reply = { salt: "YQ==", sessionSalt: "Yg==" };
				} else if (request.command === "login") {
					reply = loginError || {
						hardware: "test",
						macAddress: "fixture",
						sessionID: "test",
						shsVersion: "1",
					};
				} else {
					requests.push(request);
					reply = replies.shift();
					if (reply === undefined) {
						return;
					}
				}
				const frame =
					typeof reply === "number"
						? { responseCode: -1, response: { errorCode: reply } }
						: { responseCode: 1, currentTimestamp: 20261227140021, response: reply };
				const updates = request.command === "getAllNewInfos" ? inventoryUpdates : "";
				queueMicrotask(() => transport.emit("data", JSON.stringify(frame) + "\n" + updates));
			},
		});
		sockets.push(transport);
		queueMicrotask(connected);
		return transport;
	});
	return { bridge, timers, intervals, sockets, requests, states, logs };
}

describe("Gateway synchronization", () => {
	afterEach(() => sinon.restore());

	it("round-trips calendar dates including leap day and December", () => {
		for (const stamp of ["20240229125959", "20260101120000", "20261227140021"]) {
			assert.equal(dates.dateToString(dates.stringToDate(stamp)), stamp);
		}
		assert.equal(dates.dateToString(new Date(0)), "0");
	});

	it("ignores login timestamps and retries 72 exactly once on the same socket", async () => {
		const { bridge, requests, sockets, states, intervals, timers } = gateway([72, inventory]);
		bridge.retryCounter = 2;
		await bridge.Connect();
		assert.equal(sockets.length, 1);
		assert.equal(requests.length, 2);
		for (const request of requests) {
			assert.equal(request.command, "getAllNewInfos");
			assert.equal(request.timestamp, "0");
			assert.equal(request.compatibilityConfigurationVersion, "0");
			assert.equal(request.languageTranslationVersion, "0");
			assert.equal(request.sessionID, "test");
		}
		assert.deepEqual(states, [true]);
		assert.equal(bridge.retryCounter, 0);
		assert.equal(intervals.size, 1);
		await bridge.handleDisconnect(true);
		assert.equal(intervals.size, 0);
		assert.equal(timers.size, 0);
		assert.deepEqual(states, [true, false]);
	});

	it("closes every failed session and backs off after three quick retries", async () => {
		const { bridge, timers, sockets, intervals, requests, states, logs } = gateway(Array(10).fill(72));
		await bridge.Connect();
		for (let i = 0; i < 5; i++) {
			assert.equal(requests.length, 2 * (i + 1));
			assert.equal(sockets.length, i + 1);
			assert.ok(sockets.every(socket => socket.destroy.calledOnce));
			assert.equal(intervals.size, 0);
			assert.equal(bridge.promiseQueue.length, 0);
			assert.equal(bridge.loginResponse, null);
			assert.equal(bridge.socket, null);
			assert.deepEqual([...timers.values()], [i < 3 ? 10000 : 1800000]);
			assert.equal(bridge.retryCounter, Math.min(i + 1, 3));
			assert.throws(() => bridge.sendAndReceiveCommand({}), /not ready/);
			if (i < 4) {
				const retry = timers.keys().next().value;
				timers.delete(retry);
				await retry();
			}
		}
		assert.ok(states.every(state => state === false));
		assert.match(logs.join(" "), /Retrying in 30 minutes/);
		await bridge.handleDisconnect(true);
		assert.equal(timers.size, 0);
	});

	for (const code of [50, 70]) {
		it(`does not reconnect after login rejection ${code}`, async () => {
			const { bridge, timers, sockets, requests } = gateway([], code);
			await bridge.Connect();
			assert.equal(requests.length, 0);
			assert.equal(timers.size, 0);
			assert.ok(sockets[0].destroy.calledOnce);
		});
	}

	it("does not report readiness for an incomplete response", async () => {
		const { bridge, states, timers, sockets } = gateway([{}]);
		await bridge.Connect();
		assert.deepEqual(states, [false]);
		assert.ok(sockets[0].destroy.calledOnce);
		assert.deepEqual([...timers.values()], [10000]);
		await bridge.handleDisconnect(true);
	});

	it("cleans up a timed-out inventory and cancels the scheduled reconnect on unload", async () => {
		const { bridge, timers, intervals, sockets, states } = gateway([]);
		const started = new Promise(resolve => {
			const request = bridge.requestDeviceLists.bind(bridge);
			bridge.requestDeviceLists = async (socket, sessionID, signal) => {
				const response = request(socket, sessionID, signal);
				resolve(true);
				return response;
			};
		});
		const connecting = bridge.Connect();
		await started;
		assert.deepEqual([...timers.values()], [15000]);
		assert.deepEqual(states, []);
		timers.keys().next().value();
		await connecting;
		assert.deepEqual(states, [false]);
		assert.equal(bridge.promiseQueue.length, 0);
		assert.equal(intervals.size, 0);
		assert.ok(sockets[0].destroy.calledOnce);
		assert.deepEqual([...timers.values()], [10000]);
		await bridge.handleDisconnect(true);
		assert.equal(timers.size, 0);
	});

	it("does not reconnect when stopped during device initialization", async () => {
		const { bridge, timers, intervals, sockets, states } = gateway([inventory]);
		bridge.processAllNewDeviceInfos = async () => {
			assert.deepEqual(states, []);
			await bridge.handleDisconnect(true);
		};
		await bridge.Connect();
		assert.ok(sockets[0].destroy.calledOnce);
		assert.deepEqual(states, [false]);
		assert.equal(timers.size, 0);
		assert.equal(intervals.size, 0);
	});

	for (const expiredIndex of [0, 1]) {
		it(`isolates late replies after command ${expiredIndex + 1} times out`, async () => {
			const { bridge, timers, intervals, sockets, states, requests } = gateway([
				inventory,
				undefined,
				undefined,
				inventory,
			]);
			await bridge.Connect();
			const send = value => bridge.sendAndReceiveCommand(commands.createSetDeviceValueCmd(12, value));
			const first = send(10);
			const second = send(20);
			const results = Promise.allSettled([first.promise, second.promise]);
			const deadlines = [...timers.keys()];
			deadlines[expiredIndex]();
			assert.equal(bridge.promiseQueue.length, 0);
			assert.ok(sockets[0].destroy.calledOnce);
			assert.equal(intervals.size, 0);
			assert.throws(() => send(30), /not ready/);
			const outcomes = (await results).map(outcome => {
				assert.equal(outcome.status, "rejected");
				return outcome.reason;
			});
			assert.equal(outcomes[expiredIndex], "timeout");
			assert.match(outcomes[1 - expiredIndex].message, /disconnected/);
			assert.deepEqual([...timers.values()], [10000]);
			const retry = timers.keys().next().value;
			timers.delete(retry);
			await retry();
			assert.deepEqual(states, [true, false, true]);
			assert.equal(requests.length, 4);

			const current = send(40);
			deadlines[1 - expiredIndex]();
			sockets[0].emit("data", '{"responseCode":1}\n{"responseCode":-1}\n');
			assert.equal(bridge.promiseQueue.length, 1);
			sockets[1].emit("data", '{"responseCode":1,"response":{"value":40}}\n');
			assert.deepEqual((await current.promise).response, { value: 40 });
			assert.equal(timers.size, 0);
			await bridge.handleDisconnect(true);
		});
	}

	it("does not leave a pending deadline or queue entry after a write failure", async () => {
		const { bridge, sockets, timers } = gateway([inventory]);
		await bridge.Connect();
		sinon.stub(sockets[0], "write").onSecondCall().throws(new Error("Write failed"));
		const pending = bridge.sendAndReceiveCommand(commands.createSetDeviceValueCmd(12, 10));
		await assert.rejects(pending.promise, /Write failed/);
		assert.equal(bridge.promiseQueue.length, 0);
		assert.deepEqual([...timers.values()], [10000]);
		await bridge.handleDisconnect(true);
	});

	it("keeps FIFO order and ignores cleared deadlines after success or error", async () => {
		const { bridge, timers, sockets } = gateway([inventory]);
		await bridge.Connect();
		const first = bridge.sendAndReceiveCommand(commands.createSetDeviceValueCmd(12, 10));
		const second = bridge.sendAndReceiveCommand(commands.createSetDeviceValueCmd(12, 20));
		const deadlines = [...timers.keys()];
		const failed = assert.rejects(second.promise, { response: { errorCode: 72 } });
		sockets[0].emit("data", '{"responseCode":2}\n{"responseCode":1}\n');
		deadlines[0]();
		sockets[0].emit("data", '{"responseCode":-1,"response":{"errorCode":72}}\n');
		deadlines[1]();
		assert.equal((await first.promise).responseCode, 1);
		await failed;
		assert.equal(timers.size, 0);
		assert.ok(sockets[0].destroy.notCalled);
		await bridge.handleDisconnect(true);
	});

	it("ignores stale close events and cancels pending requests on unload", async () => {
		const { bridge, sockets, timers, intervals, states } = gateway([inventory]);
		await bridge.Connect();
		const pending = bridge.sendAndReceiveCommand(
			require("./lib/comunication/CommandFactory").default.createKeepAliveCmd(),
		);
		const rejected = assert.rejects(pending.promise, /disconnected/);
		sockets[0].emit("close");
		await bridge.handleDisconnect(true);
		await rejected;
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(timers.size, 0);
		assert.equal(intervals.size, 0);
		assert.deepEqual(states, [true, false]);
	});
});

const drive = { deviceID: 2, masterDeviceID: 1, deviceName: "Drive", deviceDesignation: "Drive" };
const definitions = [
	{ deviceDesignation: "Drive", deviceType: { kind: "position" } },
	{ deviceDesignation: "Unsupported", deviceType: { kind: "unknown" } },
];
const discoveryInventory = {
	...inventory,
	newCompatibilityConfiguration: { compatibleRadioStandards: [{ compatibleDevices: definitions }] },
};

function update(responseMessage, response) {
	return JSON.stringify({ responseCode: 2, responseMessage, response }) + "\n";
}

const infoFrame = update("newDeviceInfo", drive);
const valueFrame = update("newDeviceValue", { deviceID: 2, value: 42 });
const flush = () => new Promise(resolve => setImmediate(resolve));

describe("Partial gateway inventories", () => {
	afterEach(() => sinon.restore());

	for (const [label, reply] of Object.entries({
		empty: { newDeviceInfos: [] },
		partial: {
			...discoveryInventory,
			newDeviceInfos: [drive],
			newDeviceValues: null,
			newLanguageTranslation: null,
		},
		missing: {
			newDeviceInfos: [drive],
			newCompatibilityConfiguration: discoveryInventory.newCompatibilityConfiguration,
		},
		malformedValues: { ...discoveryInventory, newDeviceInfos: [drive], newDeviceValues: {} },
	})) {
		it(`accepts an explicit inventory without optional lists: ${label}`, async () => {
			const { bridge, states } = gateway([reply]);
			bridge.adapter.setObjectNotExistsAsync = sinon.stub().resolves();
			await bridge.Connect();
			assert.deepEqual(states, [true]);
			assert.equal(bridge.deviceManager.getAllDevices().length, reply.newDeviceInfos.length);
			await bridge.handleDisconnect(true);
		});
	}

	it("uses valid siblings and keeps known devices across partial reconnects", async () => {
		const { bridge, states, logs, timers } = gateway([
			{
				newCompatibilityConfiguration: {
					compatibleRadioStandards: [
						null,
						{ compatibleDevices: {} },
						{
							compatibleDevices: [
								null,
								{ deviceDesignation: "Drive", deviceType: {} },
								{ ...definitions[0], deviceType: { kind: "position", switchingValues: [null] } },
							],
						},
					],
				},
				newLanguageTranslation: { newTranslatedStrings: [null] },
				newDeviceInfos: [null, { ...drive, deviceID: "bad.id" }, { ...drive, deviceName: "private-name" }],
				newDeviceValues: [null, {}, { deviceID: 2, value: 0, valueTimestamp: { toString: null } }],
			},
			{ newDeviceValues: [{ deviceID: 2, value: 42 }] },
			{ newDeviceInfos: [] },
		]);
		bridge.adapter.setObjectNotExistsAsync = sinon.stub().resolves();
		const write = sinon.spy();
		bridge.adapter.setStateAsync = write;
		const remove = sinon.spy(bridge.deviceManager, "deleteDevice");
		await bridge.Connect();
		for (let i = 0; i < 3; i++) {
			assert.equal(states.at(-1), true);
			assert.equal(bridge.deviceManager.getAllDevices().length, 1);
			if (i < 2) {
				await bridge.handleDisconnect();
				const retry = timers.keys().next().value;
				timers.delete(retry);
				await retry();
			}
		}
		sinon.assert.calledWithExactly(write, "devices.1.2.control.position", 0, true);
		sinon.assert.calledWithExactly(write, "devices.1.2.control.position", 42, true);
		sinon.assert.notCalled(remove);
		assert.doesNotMatch(logs.join(" "), /bad\.id|private-name|value=42|position = 42/);
		await bridge.handleDisconnect(true);
	});

	for (const [label, reply] of Object.entries({
		absent: null,
		valuesOnly: { newDeviceValues: [] },
		metadata: { newLanguageTranslation: {} },
		malformed: { ...inventory, newDeviceInfos: "private-marker" },
		invalid: { ...inventory, newDeviceInfos: [{}] },
		unresolved: { ...inventory, newDeviceInfos: [drive] },
		unknown: { newDeviceValues: [{ deviceID: 2, value: 42 }] },
	})) {
		it(`rejects unusable inventory: ${label}`, async () => {
			const { bridge, states, logs, timers, intervals, requests } = gateway([72, reply]);
			bridge.retryCounter = 3;
			await bridge.Connect();
			assert.equal(requests.length, 2);
			assert.deepEqual(states, [false]);
			assert.equal(intervals.size, 0);
			assert.deepEqual([...timers.values()], [1800000]);
			assert.doesNotMatch(logs.join(" "), /private-marker|lists synchronized/);
			await bridge.handleDisconnect(true);
		});
	}
});

describe("Runtime device discovery", () => {
	afterEach(() => sinon.restore());

	it("creates the master before its child once and applies immediate feedback in order", async () => {
		const { bridge, sockets } = gateway([discoveryInventory]);
		const create = sinon.stub().resolves();
		const write = sinon.spy();
		bridge.adapter.setObjectNotExistsAsync = create;
		await bridge.Connect();
		bridge.adapter.setStateAsync = write;
		sockets[0].emit(
			"data",
			infoFrame + infoFrame + valueFrame + update("newDeviceValue", { deviceID: 2, value: 0 }),
		);
		await flush();
		assert.equal(create.firstCall?.args[0], "devices.1");
		assert.equal(create.secondCall.args[0], "devices.1.2");
		assert.equal(create.withArgs("devices.1.2.control.position").callCount, 1);
		assert.deepEqual(write.args, [
			["devices.1.2.control.position", 42, true],
			["devices.1.2.control.position", 0, true],
		]);
		await bridge.handleDisconnect(true);
	});

	it("waits for the inventory when discovery follows the list reply in the same chunk", async () => {
		const updates = infoFrame + update("newDeviceValue", { deviceID: "2", value: 42 });
		const { bridge } = gateway([discoveryInventory], 0, updates);
		bridge.adapter.setObjectNotExistsAsync = sinon.stub().resolves();
		const write = sinon.spy();
		bridge.adapter.setStateAsync = write;
		await bridge.Connect();
		await flush();
		sinon.assert.calledWithExactly(write, "devices.1.2.control.position", 42, true);
		await bridge.handleDisconnect(true);
	});

	it("ignores invalid and unsupported announcements and never moves known devices", async () => {
		const { bridge, sockets } = gateway([{ ...discoveryInventory, newDeviceInfos: [drive] }]);
		const create = sinon.stub().resolves();
		bridge.adapter.setObjectNotExistsAsync = create;
		await bridge.Connect();
		create.resetHistory();
		for (const change of [
			{ masterDeviceID: 9, deviceName: "Changed" },
			{ deviceID: 3, deviceDesignation: "Missing" },
			{ deviceID: 4, deviceDesignation: "Unsupported" },
			{ deviceID: "5.6" },
			{ deviceID: null },
			{ deviceID: 7, masterDeviceID: "8.9" },
		]) {
			sockets[0].emit("data", update("newDeviceInfo", { ...drive, ...change }));
		}
		await flush();
		sinon.assert.notCalled(create);
		assert.equal(bridge.deviceManager.getDevice(2).name, "Drive");
		await bridge.handleDisconnect(true);
	});

	it("allows retry after failed creation and uses the standalone discovery path", async () => {
		const { bridge, sockets, logs } = gateway([discoveryInventory]);
		const create = sinon.stub().resolves();
		create.onSecondCall().rejects(new Error("fixture"));
		bridge.adapter.setObjectNotExistsAsync = create;
		const write = sinon.spy();
		await bridge.Connect();
		bridge.adapter.setStateAsync = write;
		const frame = update("newDeviceInfo", { ...drive, masterDeviceID: undefined });
		sockets[0].emit("data", frame + valueFrame);
		await flush();
		assert.ok(logs.some(message => message.includes("Device update failed")));
		assert.equal(bridge.deviceManager.getDevice(2), undefined);
		sinon.assert.notCalled(write);
		sockets[0].emit("data", frame + valueFrame);
		await flush();
		sinon.assert.calledOnceWithExactly(write, "devices.2.2.control.position", 42, true);
		await bridge.handleDisconnect(true);
	});

	it("does not register or continue a delayed creation after reconnect", async () => {
		const { bridge, sockets, timers } = gateway([discoveryInventory, discoveryInventory]);
		const pending = sinon.promise();
		const create = sinon.stub().resolves();
		create.onSecondCall().returns(pending);
		bridge.adapter.setObjectNotExistsAsync = create;
		const write = sinon.spy();
		await bridge.Connect();
		bridge.adapter.setStateAsync = write;
		sockets[0].emit("data", infoFrame + valueFrame);
		await flush();
		sinon.assert.calledTwice(create);
		await bridge.handleDisconnect();
		await timers.keys().next().value();
		write.resetHistory();
		sockets[1].emit("data", update("newDeviceInfo", { ...drive, masterDeviceID: 3 }) + valueFrame);
		await flush();
		const count = create.callCount;
		pending.resolve(undefined);
		await flush();
		assert.equal(create.callCount, count);
		assert.equal(bridge.deviceManager.getDevice(2).devicePrefix, "devices.3.2");
		sinon.assert.calledOnceWithExactly(write, "devices.3.2.control.position", 42, true);
		await bridge.handleDisconnect(true);
	});
});
