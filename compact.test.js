"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire");

function createCompactFactory() {
	const bridge = proxyquire("./lib/SchellenbergBridge", {
		"./comunication/SmartSocketFactory": {
			default: {
				async createSocketAndLogin() {
					throw new Error("Gateway offline");
				},
			},
		},
	});

	return proxyquire("./main", {
		"./lib/SchellenbergBridge": bridge,
		"@iobroker/adapter-core": {
			"@noCallThru": true,
			Adapter: class extends EventEmitter {
				config = { smartFriendsCredentialId: "test" };
				log = { debug() {}, info() {}, warn() {}, error() {} };
				timers = new Set();

				setTimeout(callback) {
					this.timers.add(callback);
					return callback;
				}

				clearTimeout(callback) {
					this.timers.delete(callback);
				}

				async setObjectNotExistsAsync() {}
				async setStateChangedAsync() {}
				async setForeignStateAsync() {}
			},
			Credentials: {
				getCredentialForm: () => "login",
				async subscribeCredentials(adapter, id, callback) {
					adapter.changeCredential = credential => callback(id, credential);
					return () => {
						adapter.changeCredential = null;
					};
				},
			},
		},
	});
}

describe("Gateway port", () => {
	const { native } = require("./io-package.json");
	const createAdapter = createCompactFactory();

	async function getBridgePort(settings) {
		const adapter = createAdapter();
		adapter.config = { ...native, smartFriendsIP: "192.0.2.1", ...settings };
		try {
			await adapter.checkSettings();
			await adapter.initObjects();
			await adapter.connectToGateway({});
			return adapter.bridge.port;
		} finally {
			await adapter.onUnload(() => {});
		}
	}

	it("uses the native default when the port is missing", async () => {
		assert.equal(native.smartFriendsPort, 4300);
		assert.equal(await getBridgePort({ smartFriendsPort: undefined }), native.smartFriendsPort);
	});

	for (const port of [1, 4900, 65535]) {
		it(`preserves configured port ${port}`, async () => {
			assert.equal(await getBridgePort({ smartFriendsPort: port }), port);
		});
	}

	for (const port of [0, 65536, 4300.5, "4900", null]) {
		it(`rejects invalid port ${JSON.stringify(port)}`, async () => {
			await assert.rejects(getBridgePort({ smartFriendsPort: port }), /Invalid smartFriendsPort/);
		});
	}
});

describe("Compact mode bridge isolation", () => {
	async function startPair() {
		const createAdapter = createCompactFactory();
		const adapters = [createAdapter(), createAdapter()];
		for (const adapter of adapters) {
			await adapter.initObjects();
			await adapter.connectToGateway({});
			await adapter.subscribeToCredentialChanges();
			assert.equal(adapter.timers.size, 1);
		}
		return adapters;
	}

	it("cancels only the unloading instance's pending retry", async () => {
		const [first, second] = await startPair();
		await first.onUnload(() => {});
		assert.equal(first.timers.size, 0);
		assert.equal(first.changeCredential, null);
		assert.equal(second.timers.size, 1);
		await second.onUnload(() => {});
		assert.equal(second.timers.size, 0);
	});

	it("replaces and removes only the affected instance's bridge on credential changes", async () => {
		const [first, second] = await startPair();
		const original = first.deviceManager.bridge;
		const other = second.deviceManager.bridge;
		await first.changeCredential({ values: { login: "test", password: "dummy" } });
		assert.notEqual(first.deviceManager.bridge, original);
		assert.equal(first.timers.size, 1);
		assert.equal(second.timers.size, 1);

		assert.equal(second.deviceManager.bridge, other);
		await second.changeCredential(null);
		assert.equal(second.deviceManager.bridge, null);
		assert.equal(second.timers.size, 0);
		assert.equal(first.timers.size, 1);
		assert.ok(first.deviceManager.bridge);
	});
});
