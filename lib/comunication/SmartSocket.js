"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------
//TLS Socket Wrapper to handle all types of
//events occurring and passing on received data
//--------------------------------------------------

const { isIPv4 } = require("node:net");
const tls = require("node:tls");
const Deferred = require("../helpers/Deferred.js");
const CommandFactory = require("./CommandFactory.js");

class SmartSocket {
	constructor(adapter, ipAddress, port, certText, ignoreSslErrors) {
		this.adapter = adapter;
		this.ipAddress = ipAddress;
		this.certText = certText;
		this.port = port;
		this.ignoreSslErrors = ignoreSslErrors === true;
	}

	setDelegate(dataDelegate) {
		this.dataDelegate = dataDelegate;
	}

	setupSocket(dataDelegate) {
		this.adapter.log.debug("Setting up socket...");
		const socketOptions = {
			timeout: 10000,
			secureProtocol: "TLSv1_2_method",
			host: this.ipAddress,
			port: this.port,
			ca: this.certText,
			checkServerIdentity(host, cert) {
				// Legacy SmartFriends boxes identify themselves by a fixed CN, not their LAN address.
				const legacy = isIPv4(host) && cert.subjectaltname === undefined && cert.subject.CN === "homeserver";
				return tls.checkServerIdentity(legacy ? "homeserver" : host, cert);
			},
			rejectUnauthorized: !this.ignoreSslErrors,
		};

		/**
		 * @returns {Promise<SmartSocket>}
		 */
		return new Promise((resolve, reject) => {
			if (dataDelegate) {
				this.dataDelegate = dataDelegate;
			}
			const onSetupTimeout = () => reject(new Error("TLS setup timed out"));
			const onSetupClose = () => reject(new Error("Socket closed during TLS setup"));
			this.internalSocket = tls
				.connect(socketOptions, () => {
					if (this.internalSocket) {
						this.internalSocket.off("timeout", onSetupTimeout);
						this.internalSocket.off("close", onSetupClose);
						this.internalSocket.on("error", err => {
							this.adapter.log.error(`Gateway socket error: ${err.code || "unknown"}`);
							setImmediate(() => {
								if (this.dataDelegate) {
									this.dataDelegate.handleDisconnect();
								}
							});
						});
						if (!this.internalSocket.authorized && !this.ignoreSslErrors) {
							this.adapter.log.error(
								`Setup connection not authorized with error: ${this.internalSocket.authorizationError}`,
							);
							reject(this.internalSocket.authorizationError.toString());
						} else if (this.internalSocket.authorized || this.ignoreSslErrors) {
							this.internalSocket.setEncoding("utf8");
							if (this.ignoreSslErrors && !this.internalSocket.authorized) {
								this.adapter.log.warn(
									`SSL certificate validation disabled. Connection established despite certificate error: ${this.internalSocket.authorizationError}`,
								);
							}
							this.setupSocketEvents();
							this.adapter.log.debug("Setup socket successfully");
							resolve(this);
						}
					}
				})
				.once("close", onSetupClose)
				.once("timeout", onSetupTimeout)
				.on("error", err => {
					const message =
						err.code === "ERR_TLS_CERT_ALTNAME_INVALID"
							? "ERR_TLS_CERT_ALTNAME_INVALID: Check the configured gateway address and certificate. Expected a matching address or a legacy homeserver certificate without a SAN."
							: `Gateway connection error: ${err.code || "unknown"}`;
					this.adapter.log.error(message);
					reject(new Error(message));
				});
		});
	}

	setupSocketEvents() {
		this.adapter.log.debug("Setting up socket events...");
		if (this.internalSocket) {
			let pending = "";
			this.internalSocket.on("data", data => {
				pending += data.toString();
				if (!data.includes("\n")) {
					return;
				}

				const lines = pending.split(/\r?\n/);
				pending = lines.pop() ?? "";
				for (const line of lines) {
					if (line.trim()) {
						this.dataDelegate?.handleMessage(line);
					}
				}
			});
			this.internalSocket.on("timeout", () => {
				this.adapter.log.warn("Socket timeout (no activity).");

				// Nur Keepalive schicken statt reconnect
				if (this.keepAliveHandler && this.dataDelegate?.sendCommand) {
					this.adapter.log.debug("Sending keepalive due to socket timeout.");
					this.dataDelegate.sendCommand(CommandFactory.default.createKeepAliveCmd());
				}
			});
			this.internalSocket.on("end", () => {
				// just log end event, as close event will be triggered afterwards and handle the disconnect
				this.adapter.log.warn("Socket ended");
			});
			this.internalSocket.on("close", () => {
				this.adapter.log.warn("Socket closed");
				setImmediate(() => {
					if (this.dataDelegate) {
						this.dataDelegate.handleDisconnect();
					}
				});
			});
		}
	}

	startKeepAlive() {
		this.keepAliveHandler = this.adapter.setInterval(() => {
			this.sendJSONCommand(CommandFactory.default.createKeepAliveCmd());
		}, 5000);
	}

	stopKeepAlive() {
		if (this.keepAliveHandler) {
			this.adapter.clearInterval(this.keepAliveHandler);
			this.keepAliveHandler = null;
		}
	}

	close() {
		this.stopKeepAlive();
		this.dataDelegate = null;

		if (this.internalSocket) {
			this.internalSocket.destroy();
			this.internalSocket = null;
		}
	}

	//only sending command without waiting for response in the local MessageHandler.
	// Does not resolve when send fails.
	//be advised, that a may occurring response is discarded and may result in an error
	sendJSONCommand(command) {
		if (command.command === "keepalive") {
			this.adapter.log.silly("Sending command with method: keepalive");
		} else {
			this.adapter.log.debug(`Sending command with method: ${command.command}`);
		}
		const localPromise = new Deferred.default(this.adapter, (resolve, reject) => {
			if (this.internalSocket && command) {
				this.internalSocket.write(command.toString());
				this.internalSocket.write("\n");
				resolve();
			} else {
				this.adapter.log.error("Error sending command. Check socket or JSONCommand.");
				reject("Something went wrong");
			}
		});
		return localPromise;
	}

	sendAndReceiveCommand(command, sessionkey) {
		const delegate = this.dataDelegate;
		let sent = false;
		const pending = new Deferred.default(
			this.adapter,
			(_resolve, reject) => {
				if (!this.internalSocket || !command || !delegate) {
					reject(new Error("Gateway socket not ready"));
					return;
				}
				this.adapter.log.debug("Sending gateway command");
				try {
					this.internalSocket.write(command.toString(sessionkey));
					this.internalSocket.write("\n");
					sent = true;
				} catch (error) {
					reject(error);
					void delegate.handleDisconnect();
					return;
				}
			},
			command?.timeout ?? 5000,
			entry => delegate.handleCommandTimeout(entry),
		);
		if (sent) {
			delegate.queueUpPromise(pending);
		}
		return pending;
	}
}

exports.SmartSocket = SmartSocket;
