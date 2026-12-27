"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------
//TLS Socket Wrapper to handle all types of
//events occurring and passing on received data
//--------------------------------------------------

const tls = require("node:tls");
const Deferred = require("../helpers/Deferred.js");
const CommandFactory = require("./CommandFactory.js");

class SmartSocket {
	constructor(adapter, ipAddress, port, certText, ignoreSslErrors) {
		this.adapter = adapter;
		this.ipAddress = ipAddress;
		this.certText = certText;
		this.port = port;
		this.tempByteChunk = "";
		this.ignoreSslErrors = ignoreSslErrors;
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
			rejectUnauthorized: !this.ignoreSslErrors,
		};

		// Only validate server identity if SSL errors are NOT ignored
		if (!this.ignoreSslErrors) {
			socketOptions.checkServerIdentity = (host, cert) => {
				this.adapter.log.debug(`Cert issuer organization: ${cert.issuer.O}`);
				return undefined;
			};
		}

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
					this.adapter.log.error(`Gateway connection error: ${err.code || "unknown"}`);
					reject(err.toString());
				});
		});
	}

	setupSocketEvents() {
		this.adapter.log.debug("Setting up socket events...");
		if (this.internalSocket) {
			this.internalSocket.on("data", data => {
				if (data.indexOf("\n") < 0) {
					this.tempByteChunk += data.toString();
				} else {
					this.tempByteChunk += data.toString();
					const tempSplit = this.tempByteChunk.split("\n");
					for (const tempSplitString of tempSplit) {
						if (tempSplitString !== "") {
							if (this.dataDelegate) {
								this.dataDelegate.handleMessage(tempSplitString);
							}
						}
					}
					this.tempByteChunk = "";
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
		this.adapter.log.debug(`Sending command with method: ${command.command}`);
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

	//sends command and waits for receive in the promise queue of the message handler
	//don't know if the output socket of the gateway is in-order, so maybe there needs
	//to be some checking
	sendAndReceiveCommand(command, sessionkey) {
		const timeout = command.timeout ?? 5000; // default timeout is 5 sec

		const localPromise = new Deferred.default(
			this.adapter,
			(resolve, reject) => {
				if (this.internalSocket && command) {
					this.adapter.log.debug("Sending gateway command");
					this.internalSocket.write(command.toString(sessionkey));
					this.internalSocket.write("\n");
				} else {
					reject();
				}
			},
			timeout,
		);
		if (this.dataDelegate) {
			this.dataDelegate.queueUpPromise(localPromise);
		}
		return localPromise;
	}
}

exports.SmartSocket = SmartSocket;
