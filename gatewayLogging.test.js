"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { describe, it } = require("mocha");
const { SmartSocket } = require("./lib/comunication/SmartSocket");
const commands = require("./lib/comunication/CommandFactory").default;

describe("SmartSocket", () => {
	it("keeps authentication and session data on the wire and out of debug logs", async () => {
		const logs = [];
		const adapter = {
			log: { debug: message => logs.push(message) },
			setTimeout: () => {},
			clearTimeout: () => {},
		};
		const socket = new SmartSocket(adapter, "localhost", 4300, "", false);
		let sent = "";
		const transport = Object.assign(new EventEmitter(), {
			write: chunk => {
				sent += chunk;
			},
		});
		socket.internalSocket = transport;
		const received = [];
		socket.setDelegate({
			queueUpPromise: pending => pending.resolve({}),
			handleMessage: message => received.push(message),
		});
		socket.setupSocketEvents();

		await socket.sendJSONCommand(commands.createHeloCmd("private-user")).promise;
		const login = commands.createLoginCommand("private-user", "private-digest", "private-symbol", "1", "1");
		await socket.sendAndReceiveCommand(login, undefined).promise;
		await socket.sendAndReceiveCommand(commands.createKeepAliveCmd(), "private-session").promise;
		const response = JSON.stringify({ response: { sessionID: "private-token", salt: "private-salt" } });
		transport.emit("data", response + "\n");
		assert.deepEqual(received, [response]);
		transport.emit("data", '{"part":1}\n\n');

		const frames = sent
			.trim()
			.split("\n")
			.map(line => JSON.parse(line));
		assert.equal(frames[0].username, "private-user");
		assert.equal(frames[1].digest, "private-digest");
		assert.equal(frames[2].sessionID, "private-session");
		assert.deepEqual(received, [response, '{"part":1}']);
		assert.doesNotMatch(logs.join("\n"), /private-/);
	});
});

it("does not echo login failures or invalid JSON received from the gateway", async () => {
	const proxyquire = require("proxyquire");
	const { SchellenbergBridge } = proxyquire("./lib/SchellenbergBridge", {
		"./comunication/SmartSocketFactory": {
			default: {
				async createSocketAndLogin() {
					throw { responseMessage: "private-message", response: { errorCode: 50, sessionID: "private-id" } };
				},
			},
		},
	});
	const logs = [];
	const log = message => logs.push(message);
	const bridge = new SchellenbergBridge(
		{
			config: {},
			log: { debug: log, info: log, warn: log, error: log },
			setAdapterConnectionState: async () => {},
		},
		{},
	);
	await bridge.Connect();
	bridge.handleMessage('{"responseCode":-1,"responseMessage":"private-message"}');
	bridge.handleMessage("private-invalid-json");
	assert.match(logs.join(" "), /rejected/);
	assert.doesNotMatch(logs.join(" "), /private-/);
});

describe("Device diagnostics", () => {
	function setup(button = false) {
		const { SchellenbergBridge } = require("./lib/SchellenbergBridge");
		const logs = [];
		const log = message => logs.push(message);
		const adapter = {
			namespace: "smartfriends.0",
			config: {},
			FORBIDDEN_CHARS: /\s/g,
			log: { debug: log, info: log, warn: log, error: log },
			getObjectAsync: async () =>
				button
					? { common: { role: "button", type: "boolean" }, native: { commandValue: "private-command" } }
					: undefined,
			setObjectNotExistsAsync: async () => {},
			setStateAsync: async () => {},
			setStateChangedAsync: async () => {},
		};
		const bridge = new SchellenbergBridge(adapter, {});
		return { bridge, logs };
	}

	it("explains discovery, mapping and invalid updates without exposing names, IDs or values", async () => {
		const { bridge, logs } = setup();
		bridge.deviceDefinitions = [
			{
				deviceDesignation: "private-drive",
				deviceType: {
					type: "actuator",
					kind: "position",
					model: "analog",
					min: 0,
					max: 100,
					switchingValues: [{ name: "private-button", value: "private-command" }],
				},
			},
			{
				deviceDesignation: "private-other",
				deviceType: {
					kind: "private-kind",
					model: "private-model",
					type: "private-type",
					unit: "private-unit",
					min: "private-min",
				},
			},
			{
				deviceDesignation: "private-enum",
				deviceType: { type: "sensor", model: "text", textOptions: [{ name: "private-label", value: 1 }] },
			},
		];
		const values = ["drive", "other", "missing", "enum"].map((key, index) => ({
			deviceID: index === 1 ? "private-id" : index + 10,
			masterDeviceID: 5,
			deviceName: "private-name",
			deviceDesignation: "private-" + key,
		}));
		await bridge.processAllNewDeviceInfos({ newDeviceInfos: { values } }, new AbortController().signal);
		await bridge.handleDeviceValue({ deviceID: 10, value: "private-value" });
		await bridge.handleDeviceValue({ deviceID: 10, value: 98765 });
		await bridge.handleDeviceValue({ deviceID: 13, value: 98765 });
		const output = logs.join("\n");
		assert.doesNotMatch(output, /private-|98765/);
		assert.match(output, /Device 10: master=5.*kind=position.*switchingValues=1/);
		assert.match(output, /control.position.*role=level.*min=0.*max=100/);
		assert.match(output, /no definition/);
		assert.match(output, /no supported capability/);
		assert.match(output, /4 devices, 1 masters, 2 supported, 2 skipped/);
		assert.match(output, /expected number, received string/);
		assert.match(output, /outside configured range/);
		assert.match(output, /unknown enum value/);
	});

	it("keeps control paths, commands and exception messages out of logs", async () => {
		const { bridge, logs } = setup(true);
		bridge.deviceManager.setBridge({ sendAndReceiveCommand: async () => {} });
		await bridge.deviceManager.handleStateChange("smartfriends.0.devices.12.control.private-button", {
			val: true,
			ack: false,
		});
		bridge.deviceManager.updateDevice = async () => {
			throw new Error("private-error");
		};
		await bridge.handleDeviceUpdate({ id: 12 });
		assert.doesNotMatch(logs.join("\n"), /private-/);
		assert.match(logs.join("\n"), /Device 12/);
	});
});
