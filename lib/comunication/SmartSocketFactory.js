"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------

const fs = require("node:fs");
const SmartSocket = require("./SmartSocket");
const CommandFactory = require("./CommandFactory");
const HashHelper = require("./HashHelper");
const HeloResponse = require("./comModel/responseBody/HeloResponse");
const LoginResponse = require("./comModel/responseBody/LoginResponse");
class SmartSocketFactory {
	static async createSocketAndLogin(
		that,
		ipAddress,
		port,
		caFileName,
		username,
		password,
		cSymbol,
		shcVersion,
		shApiVersion,
		dataHandler,
		signal,
		ignoreSslErrors,
	) {
		if (!dataHandler) {
			throw new Error("Missing dataHandler. Needed for Login.");
		}

		const caText = await fs.promises.readFile(`${__dirname}/${caFileName}`, "utf8");
		signal.throwIfAborted();
		const socket = new SmartSocket.SmartSocket(that, ipAddress, port, caText, ignoreSslErrors);
		const close = () => socket.close();
		signal.addEventListener("abort", close, { once: true });

		try {
			await socket.setupSocket(dataHandler);
			signal.throwIfAborted();
			const responseHelo = await socket.sendAndReceiveCommand(CommandFactory.default.createHeloCmd(username))
				.promise;

			if (!responseHelo.response) {
				throw new Error("JSON Parsing Message Error 1");
			}

			const parsedResponseHelo = HeloResponse.default.fromObject(responseHelo.response);

			if (!parsedResponseHelo?.salt || !parsedResponseHelo?.sessionSalt) {
				throw new Error("JSON Parsing Message Error 2");
			}

			const digest = HashHelper.default.calculateDigest(
				password,
				parsedResponseHelo.salt,
				parsedResponseHelo.sessionSalt,
			);

			const responseLogin = await socket.sendAndReceiveCommand(
				CommandFactory.default.createLoginCommand(username, digest, cSymbol, shcVersion, shApiVersion),
			).promise;

			if (!responseLogin.response) {
				throw new Error("JSON Parsing Message Error 3");
			}

			const parsedResponseLogin = LoginResponse.default.fromObject(responseLogin.response);

			if (!parsedResponseLogin?.sessionID) {
				throw new Error("JSON Parsing Message Error 4");
			}

			signal.throwIfAborted();
			await dataHandler.handleLoginMessage(parsedResponseLogin);

			return socket;
		} catch (error) {
			socket.close();
			throw error;
		} finally {
			signal.removeEventListener("abort", close);
		}
	}
}
exports.default = SmartSocketFactory;
