"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { describe, it } = require("mocha");
const { SmartSocket } = require("./lib/comunication/SmartSocket");

describe("SmartSocket message framing", () => {
	function setup() {
		const transport = new EventEmitter();
		const received = [];
		const socket = new SmartSocket({ log: { debug: () => {} } }, "localhost", 4300, "", false);
		socket.internalSocket = transport;
		socket.setDelegate({ handleMessage: message => received.push(message) });
		socket.setupSocketEvents();
		return { transport, received };
	}

	it("delivers a complete line immediately and keeps the following fragment", () => {
		const { transport, received } = setup();
		transport.emit("data", '{"id":1}\n{"id":');
		assert.deepEqual(received, ['{"id":1}']);
		transport.emit("data", "2}\n");
		assert.deepEqual(received, ['{"id":1}', '{"id":2}']);
	});

	it("waits for the delimiter across chunks and delivers non-empty lines once in order", () => {
		const { transport, received } = setup();
		transport.emit("data", '{"na');
		transport.emit("data", 'me":"a');
		transport.emit("data", ' b"}');
		assert.deepEqual(received, []);
		transport.emit("data", '\r\n\n \t\n{"id":2}\n{"id":3}\n\n{"id"');
		assert.deepEqual(received, ['{"name":"a b"}', '{"id":2}', '{"id":3}']);
		transport.emit("data", ":4}\n\n");
		assert.deepEqual(received, ['{"name":"a b"}', '{"id":2}', '{"id":3}', '{"id":4}']);
	});
});
