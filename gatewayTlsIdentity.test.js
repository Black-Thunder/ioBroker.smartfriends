"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const tls = require("node:tls");
const { describe, it } = require("mocha");
const forge = require("node-forge");
const { SmartSocket } = require("./lib/comunication/SmartSocket");

describe("SmartSocket TLS verification", () => {
	const keys = forge.pki.rsa.generateKeyPair(2048);
	const key = forge.pki.privateKeyToPem(keys.privateKey);

	function certificate(dns, ip, serial) {
		const cert = forge.pki.createCertificate();
		cert.publicKey = keys.publicKey;
		cert.serialNumber = serial;
		cert.validity.notBefore = new Date(Date.now() - 60000);
		cert.validity.notAfter = new Date(Date.now() + 3600000);
		cert.setSubject([{ name: "commonName", value: dns }]);
		cert.setIssuer(cert.subject.attributes);
		cert.setExtensions([
			{ name: "subjectAltName", altNames: [{ type: 2, value: dns }, { type: 7, ip }] },
		]);
		cert.sign(keys.privateKey, forge.md.sha256.create());
		return forge.pki.certificateToPem(cert);
	}

	const matching = certificate("localhost", "127.0.0.1", "01");
	const other = certificate("other.invalid", "192.0.2.1", "02");

	async function connect(host, cert, logs, ignore = false, ca = cert) {
		const server = tls.createServer({ key, cert });
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		const log = { debug: () => {}, warn: msg => logs.push(msg), error: msg => logs.push(msg) };
		const socket = new SmartSocket({ log }, host, address.port, ca, ignore);
		try {
			await socket.setupSocket(null);
			return socket.internalSocket.authorized;
		} finally {
			socket.close();
			server.close();
		}
	}

	for (const host of ["localhost", "127.0.0.1"]) {
		it(`accepts a trusted certificate matching ${host}`, async () => {
			assert.equal(await connect(host, matching, []), true);
		});

		it(`rejects a trusted certificate for another target at ${host}`, async () => {
			const logs = [];
			await assert.rejects(connect(host, other, logs), /ERR_TLS_CERT_ALTNAME_INVALID/);
			assert.match(logs.join(), /configured gateway address/);
			assert.doesNotMatch(logs.join(), /other\.invalid|192\.0\.2\.1/);
		});
	}

	it("rejects an untrusted certificate even with a matching IP", async () => {
		await assert.rejects(connect("127.0.0.1", matching, [], false, other), /SELF_SIGNED_CERT/);
	});

	it("allows an identity mismatch only with an explicit opt-in and warning", async () => {
		const logs = [];
		assert.equal(await connect("127.0.0.1", other, logs, true), false);
		assert.match(logs.join(), /validation disabled.*ERR_TLS_CERT_ALTNAME_INVALID/);
	});
});
