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
