"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { describe, it } = require("mocha");
const { SmartSocket } = require("./lib/comunication/SmartSocket");
const commands = require("./lib/comunication/CommandFactory").default;

describe("SmartSocket", () => {
	it("keeps authentication and session data on the wire and out of debug logs", async () => {
		const logs = [];
		const silly = [];
		const adapter = {
			log: { debug: message => logs.push(message), silly: message => silly.push(message) },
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
		await socket.sendJSONCommand(commands.createKeepAliveCmd()).promise;
		assert.doesNotMatch(logs.join("\n"), /private-|keepalive/);
		assert.deepEqual(silly, ["Sending command with method: keepalive"]);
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
	bridge.handleMessage('{"responseCode":1}');
	assert.match(logs.join(" "), /Gateway response code: 1 \(SUCCESS\)/);
	assert.match(logs.join(" "), /rejected/);
	assert.doesNotMatch(logs.join(" "), /private-/);
});

describe("Device diagnostics", () => {
	/**
	 * @param {boolean} [button] Provide a button object.
	 * @param {string | number} [commandValue] Gateway command code.
	 */
	function setup(button = false, commandValue = "private-command") {
		const { SchellenbergBridge } = require("./lib/SchellenbergBridge");
		const logs = [];
		const log = message => logs.push(message);
		const adapter = {
			namespace: "smartfriends.0",
			config: {},
			FORBIDDEN_CHARS: /\s/g,
			log: { debug: log, info: log, warn: log, error: log },
			getObjectAsync: async () =>
				button ? { common: { role: "button", type: "boolean" }, native: { commandValue } } : undefined,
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
			masterDeviceID: index === 2 ? 7 : 5,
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
		assert.match(output, /4 devices, 2 distinct masters, 2 supported devices, 2 skipped/);
		assert.match(output, /expected number, received string/);
		assert.match(output, /outside configured range/);
		assert.match(output, /unknown enum value.*type=number.*options=1/);
	});

	it("distinguishes skipped devices from unknown updates and reports technical kinds at debug level", async () => {
		const { bridge, logs } = setup();
		const warnings = [];
		bridge.adapter.log.warn = message => warnings.push(message);
		const info = { deviceID: 77, deviceName: "private-name", deviceDesignation: "private-id" };
		bridge.deviceDefinitions = [
			{
				deviceDesignation: info.deviceDesignation,
				kind: "windowHandle",
				deviceType: { type: "sensor", model: "text" },
			},
		];
		const signal = new AbortController().signal;
		await bridge.processAllNewDeviceInfos({ newDeviceInfos: { values: [info] } }, signal);
		await bridge.handleDeviceValue({ deviceID: 77, value: 0 });
		await bridge.handleDeviceValue({ deviceID: 78, value: 0 });
		assert.deepEqual(warnings, []);
		assert.match(logs.join("\n"), /kind=windowHandle/);
		assert.doesNotMatch(logs.join("\n"), /unknown device 77|private-/);
		assert.match(logs.join("\n"), /unknown device 78/);
		await bridge.processAllNewDeviceInfos({ newDeviceInfos: { values: [] } }, signal);
		await bridge.handleDeviceValue({ deviceID: 77, value: 0 });
		assert.match(logs.join("\n"), /unknown device 77/);
	});

	it("explains unfamiliar gateway definitions, discarded options and missing mappings", async () => {
		const { bridge, logs } = setup();
		const parse = require("./lib/comunication/comModel/responseBody/AllNewDeviceInfos").default;
		const definitions = [
			{
				deviceDesignation: "${SchellenbergAwningEngine}",
				deviceTypServer: "listboxActuatorRollingShutter",
				deviceType: {
					type: "actuator",
					model: "listbox",
					kind: "rollingShutter",
					representation: "rollingShutterSpecPos",
					switchingValues: [
						{ name: "${Up}", value: 1 },
						{ name: "<>", value: 0 },
					],
				},
			},
			{
				deviceDesignation: "${ZigbeeCCT}",
				unit: "lx",
				deviceType: {
					type: "actuator",
					kind: "colortemp",
					model: "colortemp",
					min: 5,
					max: 99,
					precision: 2,
					textOptions: ["HiddenText"],
					valueOptions: [{ value: "HiddenValue" }],
				},
			},
			{
				deviceDesignation: "${ServerStatus}",
				deviceType: {
					type: "sensor",
					kind: "default",
					model: "text",
					textOptions: [
						{ name: "${ServerRebooted}", value: 1 },
						{ name: "${event.state.open}", value: false },
						{ name: "Bedroom", value: "HiddenCode" },
					],
				},
			},
		];
		const parsed = parse.fromObject({
			newCompatibilityConfiguration: { compatibleRadioStandards: [{ compatibleDevices: definitions }] },
			newDeviceInfos: [...definitions, { deviceDesignation: "ZwaveGeneral" }].map((d, i) => ({
				deviceID: i + 1,
				deviceName: "Bedroom",
				deviceDesignation: d.deviceDesignation,
				deviceTypClient: "${Awning}",
				deviceTypServer: "sensorText",
				firstLevel: true,
				radioStandard: "Zwave",
				value: "HiddenValue",
			})),
		});
		bridge.prepareInventory(parsed);
		await bridge.processAllNewDeviceInfos(parsed, new AbortController().signal);
		const output = logs.join("\n");
		for (const part of [
			"designation=SchellenbergAwningEngine",
			"client=Awning",
			"server=listboxActuatorRollingShutter",
			"model=listbox, kind=rollingShutter",
			"representation=rollingShutterSpecPos",
			"switchingValues=[Up:1, toggle:0]",
			"kind=colortemp",
			"precision=2",
			"unit=lx",
			"filteredTextOptions=1",
			"valueOptions=1",
			"textOptions=[ServerRebooted:1, event.state.open:false",
			"designation=ZwaveGeneral",
			"server=sensorText",
			"radio=Zwave",
			"firstLevel=true",
			"no definition found",
		])
			assert.ok(output.includes(part), part);
		assert.doesNotMatch(output, /Bedroom|Hidden|=\[\]|textOptions=0|switchingValues=0/);
	});

	it("diagnoses malformed entries without printing untrusted labels or values", () => {
		const { bridge, logs } = setup();
		bridge.logInvalidDeviceInfos([
			null,
			{
				deviceID: 8,
				deviceName: "",
				deviceDesignation: "${ZigbeeGeneral}",
				deviceTypClient: "192.168.10.1",
				radioStandard: "${SystemZigbee}",
				deviceTypServer: "bad\nline",
				definition: { deviceType: { kind: "ABCDEF123456789", model: "secretKey", type: "a".repeat(90) } },
			},
		]);
		assert.match(logs.join(" "), /Device 8: skipped - missing device name/);
		assert.match(logs.join(" "), /designation=ZigbeeGeneral.*radio=SystemZigbee/);
		assert.doesNotMatch(logs.join(" "), /192|bad|line|ABCDEF|secretKey|a{50}/);
	});

	it("traces known button paths and numeric command codes through dispatch", async () => {
		const { bridge, logs } = setup(true, 1);
		const id = "smartfriends.0.devices.12.12.control.up";
		bridge.deviceManager.setBridge({ sendAndReceiveCommand: async () => logs.push("sent") });
		await bridge.deviceManager.handleStateChange(id, { val: true, ack: false });
		assert.deepEqual(logs, [
			`Control triggered: device=12, command=1 (state=${id})`,
			"Sending value '1' to device 12...",
			"sent",
		]);
	});

	it("does not trace free-form names, nonnumeric IDs or text commands for known buttons", async () => {
		for (const [path, command] of [
			["12.control.private-label", "123"],
			["private-master.12.control.up", "123"],
			["12.control.up", "private-command"],
		]) {
			const { bridge, logs } = setup(true, command);
			bridge.deviceManager.setBridge({ sendAndReceiveCommand: async () => {} });
			await bridge.deviceManager.handleStateChange(`smartfriends.0.devices.${path}`, { val: true, ack: false });
			assert.deepEqual(logs, ["Device 12: button control requested."]);
		}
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
