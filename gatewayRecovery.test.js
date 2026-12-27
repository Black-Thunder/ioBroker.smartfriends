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

function gateway(replies, loginError = 0) {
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
				queueMicrotask(() => transport.emit("data", JSON.stringify(frame) + "\n"));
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
