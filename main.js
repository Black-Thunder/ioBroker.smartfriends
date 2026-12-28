"use strict";

/*
 * Created with @iobroker/create-adapter v1.30.1
 */

// The adapter-core module gives you access to the core ioBroker functions you need to create an adapter
const utils = require("@iobroker/adapter-core");
const schellenbergBridge = require("./lib/SchellenbergBridge");
const commonDefines = require("./lib/helpers/CommonDefines");
const DeviceManager = require("./lib/devices/DeviceManager");

// Default gateway parameters
const { native } = require("./io-package.json");
const defaultShcVersion = "3.7.4";
const defaultShcApiVersion = "3.4";
const defaultCSymbol = "D19033i";

class ConfigurationError extends Error {}

class ConfigValidator {
	static validate(config) {
		if (config.smartFriendsPort === undefined) {
			config.smartFriendsPort = native.smartFriendsPort;
		}

		// Regex definitions matching the frontend
		const regex = {
			ip: /^(\d{1,3}\.){3}\d{1,3}$/,
			cSymbol: /^[a-zA-Z]\d{5}[a-zA-Z]$/,
			version: /^\d+(\.\d+){1,3}$/,
		};

		// Add input type validation
		const validations = {
			smartFriendsIP: function (ip) {
				return typeof ip === "string" && regex.ip.test(ip.trim());
			},
			smartFriendsPort: function (port) {
				return Number.isInteger(port) && port > 0 && port < 65536;
			},
			smartFriendsCSymbol: function (cs) {
				return typeof cs === "string" && regex.cSymbol.test(cs.trim());
			},
			smartFriendsShcVersion: function (v) {
				return typeof v === "string" && regex.version.test(v.trim());
			},
			smartFriendsShApiVersion: function (v) {
				return typeof v === "string" && regex.version.test(v.trim());
			},
		};

		const errors = Object.entries(validations)
			.filter(([key, validator]) => !validator(config[key]))
			.map(([key]) => `Invalid ${key}`);

		if (errors.length) {
			throw new ConfigurationError(errors.join(", "));
		}

		// Set defaults
		config.smartFriendsCSymbol = config.smartFriendsCSymbol || defaultCSymbol;
		config.smartFriendsShcVersion = config.smartFriendsShcVersion || defaultShcVersion;
		config.smartFriendsShApiVersion = config.smartFriendsShApiVersion || defaultShcApiVersion;
	}
}

class Smartfriends extends utils.Adapter {
	/**
	 * @param {Partial<utils.AdapterOptions>} [options]
	 */
	constructor(options) {
		super({
			...options,
			name: "smartfriends",
		});

		this.credentialUnsubscribe = null;
		this.bridge = null;
		this.stopping = false;
		this.connectionWrite = Promise.resolve();

		this.on("ready", this.onReady.bind(this));
		this.on("stateChange", this.onStateChange.bind(this));
		this.on("unload", this.onUnload.bind(this));
	}

	async checkSettings() {
		this.log.debug("Checking adapter settings...");

		if (this.config.ignoreSslErrors) {
			this.log.warn("SSL errors are ignored when communicating with the gateway. This is potentially insecure!");
		}

		ConfigValidator.validate(this.config);
	}

	/**
	 * Resolves the SmartFriends login credentials.
	 *
	 * Credentials from the central credential store are preferred.
	 * Legacy adapter configuration is used as fallback.
	 *
	 * @returns {Promise<{login: string, password: string, managed: boolean}>}
	 */
	async resolveCredentials() {
		const credentialId = this.config.smartFriendsCredentialId;

		if (typeof credentialId === "string" && credentialId) {
			if (!utils.Credentials?.getCredentials) {
				throw new ConfigurationError(
					"The credentials manager is not available. Please update js-controller to 7.2.2 or higher.",
				);
			}

			const credential = await utils.Credentials.getCredentials(this, credentialId).catch(() => {
				throw new ConfigurationError(
					"Cannot read the configured SmartFriends credentials. Check the credentials manager.",
				);
			});

			if (utils.Credentials.getCredentialForm(credential.values) !== "login") {
				throw new ConfigurationError(`Credential must contain login and password.`);
			}

			const login = credential.values.login;
			const password = credential.values.password;

			if (typeof login !== "string" || !login.trim() || typeof password !== "string" || !password) {
				throw new ConfigurationError(`Credential is incomplete.`);
			}

			return {
				login,
				password,
				managed: true,
			};
		}

		const login = this.config.smartFriendsUsername;
		const password = this.config.smartFriendsPassword;

		if (typeof login !== "string" || !login.trim()) {
			throw new ConfigurationError("SmartFriends username empty! Check settings.");
		}

		if (typeof password !== "string" || !password) {
			throw new ConfigurationError("SmartFriends password empty! Check settings.");
		}

		return {
			login,
			password,
			managed: false,
		};
	}

	async subscribeToCredentialChanges() {
		const credentialId = this.config.smartFriendsCredentialId;

		if (typeof credentialId !== "string" || !credentialId) {
			return;
		}

		this.credentialUnsubscribe = await utils.Credentials.subscribeCredentials(
			this,
			credentialId,
			async (_id, credential) => {
				if (!credential) {
					this.log.warn(`Credential was deleted. Connection to the gateway will be stopped.`);

					await this.disconnectGateway();
					return;
				}

				if (utils.Credentials.getCredentialForm(credential.values) !== "login") {
					this.log.error(`Credential must contain login and password.`);
					return;
				}

				const login = credential.values.login;
				const password = credential.values.password;

				if (typeof login !== "string" || !login.trim() || typeof password !== "string" || !password) {
					this.log.error(`Credential is incomplete.`);
					return;
				}

				this.log.info(`Credential changed. Reconnecting to gateway...`);

				if (this.bridge) {
					void this.disconnectGateway();
				}

				await this.connectToGateway({
					login,
					password,
					managed: true,
				});
			},
		);
	}

	async initObjects() {
		this.log.debug("Initializing objects...");

		try {
			// Initialize DeviceManager here when adapter is ready
			this.deviceManager = new DeviceManager(this);

			// info
			let infoPrefix = commonDefines.AdapterDatapointIDs.Info;
			await this.setObjectNotExistsAsync(infoPrefix, {
				type: "channel",
				common: {
					name: "Adapter information",
				},
				native: {},
			});

			infoPrefix += ".";

			await this.setObjectNotExistsAsync(infoPrefix + commonDefines.AdapterStateIDs.Connection, {
				type: "state",
				common: {
					name: "Connection to gateway",
					type: "boolean",
					role: "indicator.connected",
					read: true,
					write: false,
					desc: "Indicates if connection to SmartFriendsBox was successful or not",
				},
				native: {},
			});

			// gateway
			let gatewayPrefix = commonDefines.AdapterDatapointIDs.Gateway;
			await this.setObjectNotExistsAsync(gatewayPrefix, {
				type: "channel",
				common: {
					name: "Gateway information",
				},
				native: {},
			});

			gatewayPrefix += ".";

			await this.setObjectNotExistsAsync(gatewayPrefix + commonDefines.AdapterStateIDs.HardwareName, {
				type: "state",
				common: {
					name: "Hardware name",
					type: "string",
					role: "text",
					read: true,
					write: false,
					desc: "Actual Hardware name",
				},
				native: {},
			});

			await this.setObjectNotExistsAsync(gatewayPrefix + commonDefines.AdapterStateIDs.MacAddress, {
				type: "state",
				common: {
					name: "Hardware MAC address",
					type: "string",
					role: "info.mac",
					read: true,
					write: false,
					desc: "Hardware MAC address",
				},
				native: {},
			});

			// devices
			await this.setObjectNotExistsAsync(commonDefines.AdapterDatapointIDs.Devices, {
				type: "folder",
				common: {
					name: "Devices",
				},
				native: {},
			});

			await this.setAdapterConnectionState(false);
		} catch (error) {
			this.log.error("Failed to initialize objects. Check ioBroker object access.");
			throw error;
		}
	}

	disconnectGateway() {
		const bridge = this.bridge;
		this.bridge = null;
		this.deviceManager?.setBridge(null);
		return bridge ? bridge.handleDisconnect(true) : this.setAdapterConnectionState(false);
	}

	async connectToGateway(credentials) {
		this.log.info("Connecting to gateway and retrieving data...");

		if (this.stopping) {
			return;
		}
		this.bridge = new schellenbergBridge.SchellenbergBridge(this, credentials);

		if (this.deviceManager != null) {
			this.deviceManager.setBridge(this.bridge);
		}

		await this.bridge.Connect();
	}

	setAdapterConnectionState(isConnected) {
		// A disconnect must not be overtaken by an earlier asynchronous "connected" write.
		const write = this.connectionWrite.then(async () => {
			await this.setStateChangedAsync(
				`${commonDefines.AdapterDatapointIDs.Info}.${commonDefines.AdapterStateIDs.Connection}`,
				isConnected,
				true,
			);
			await this.setForeignStateAsync(`system.adapter.${this.namespace}.connected`, isConnected, true);
		});
		this.connectionWrite = write.catch(() => {});
		return write;
	}

	/**
	 * Is called when databases are connected and adapter received configuration.
	 */
	async onReady() {
		try {
			await this.initObjects();
			await this.checkSettings();

			const credentials = await this.resolveCredentials();

			this.log.debug(`Managed credentials: ${credentials.managed}`);

			await this.connectToGateway(credentials);
			if (this.stopping) {
				return;
			}

			this.subscribeStates("devices.*.control.*");

			if (credentials.managed) {
				await this.subscribeToCredentialChanges();
			}
		} catch (error) {
			this.log.error(
				error instanceof ConfigurationError
					? error.message
					: "Adapter startup failed. Check ioBroker and gateway connectivity.",
			);
		}
	}

	/**
	 * Is called when adapter shuts down - callback has to be called under any circumstances!
	 * @param {() => void} callback
	 */
	async onUnload(callback) {
		this.stopping = true;
		try {
			const disconnected = this.disconnectGateway();
			await Promise.all([disconnected, this.credentialUnsubscribe?.()]);
			this.credentialUnsubscribe = null;

			this.log.info("onUnload(): Cleaned everything up...");
		} catch {
			this.log.error("Adapter cleanup failed. Check gateway and credential store connectivity.");
		} finally {
			callback();
		}
	}

	/**
	 * Is called if a subscribed state changes
	 * @param {string} id
	 * @param {ioBroker.State | null | undefined} state
	 */
	async onStateChange(id, state) {
		if (state) {
			this.log.silly(`Control state changed (ack=${state.ack === true}).`);
			if (this.deviceManager != null) {
				await this.deviceManager.handleStateChange(id, state);
			}
		} else {
			this.log.silly("Control state deleted.");
		}
	}
}

// @ts-expect-error parent is a valid property on module
if (module.parent) {
	// Export the constructor in compact mode
	/**
	 * @param {Partial<utils.AdapterOptions>} [options]
	 */
	module.exports = options => new Smartfriends(options);
} else {
	// otherwise start the instance directly
	new Smartfriends();
}
