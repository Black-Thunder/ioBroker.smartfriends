"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { mock } = require("node:test");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire");

function createAdapter(credentials, credentialId = "test-id") {
	const factory = proxyquire("./main", {
		"@iobroker/adapter-core": {
			"@noCallThru": true,
			Adapter: class extends EventEmitter {
				config = {
					smartFriendsCredentialId: credentialId,
					smartFriendsUsername: "legacy-user",
					smartFriendsPassword: "legacy-dummy",
				};
			},
			Credentials: credentials,
		},
	});
	return factory();
}

describe("SmartFriends credential resolution", () => {
	it("prefers the configured managed login over valid legacy settings", async () => {
		const values = { login: "managed-user", password: "managed-dummy" };
		const adapter = createAdapter({
			async getCredentials(instance, id) {
				assert.equal(instance, adapter);
				assert.equal(id, "test-id");
				return { values };
			},
			getCredentialForm: () => "login",
		});

		assert.deepEqual(await adapter.resolveCredentials(), { ...values, managed: true });
	});

	it("uses legacy settings without querying the store when the ID is empty", async () => {
		const getCredentials = mock.fn(async () => ({}));
		const adapter = createAdapter({ getCredentials }, "");

		assert.deepEqual(await adapter.resolveCredentials(), {
			login: "legacy-user",
			password: "legacy-dummy",
			managed: false,
		});
		assert.equal(getCredentials.mock.callCount(), 0);
	});

	it("rejects a failed store lookup instead of falling back to valid legacy settings", async () => {
		const adapter = createAdapter({
			async getCredentials() {
				throw new Error("Store unavailable");
			},
		});

		await assert.rejects(adapter.resolveCredentials(), /Cannot read the configured SmartFriends credentials/);
	});

	it("rejects an incomplete managed login even when the legacy password is set", async () => {
		const adapter = createAdapter({
			getCredentials: async () => ({ values: { login: "managed-user", password: "" } }),
			getCredentialForm: () => "login",
		});

		await assert.rejects(adapter.resolveCredentials(), /Credential is incomplete/);
	});
});

it("omits control paths, values and external startup errors even at silly level", async () => {
	const adapter = createAdapter({});
	const logs = [];
	const log = message => logs.push(message);
	adapter.log = { silly: log, error: log, debug: log };
	await adapter.onStateChange("private-path", { val: "private-value", ack: false });
	await adapter.onStateChange("private-path", null);
	adapter.initObjects = async () => {
		throw new Error("private-error");
	};
	await adapter.onReady();
	assert.match(logs.join("\n"), /ack=false/);
	assert.match(logs.join("\n"), /startup failed/);
	assert.doesNotMatch(logs.join("\n"), /private-/);
});
