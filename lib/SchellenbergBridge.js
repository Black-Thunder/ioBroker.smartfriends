"use strict";

const maxRetries = 3; // number of connection retries when connection was lost
const reconnectInterval = 10 * 1000; // time (in ms) after which a single new reconnection try should be made
const retryInterval = 30 * 60 * 1000; // time (in ms) after which new reconnection tries should be made

const commonDefines = require("./helpers/CommonDefines");
const CommandFactory = require("./comunication/CommandFactory");
const AllNewDeviceInfos = require("./comunication/comModel/responseBody/AllNewDeviceInfos");
const JSONResponse = require("./comunication/comModel/JSONResponse");
const SmartSocketFactory = require("./comunication/SmartSocketFactory");
const CommonDefines = require("./helpers/CommonDefines");
const { diagnosticId, describeDevice, describeSkip } = require("./devices/DeviceDiagnostics");
const DeviceManager = require("./devices/DeviceManager");
const { SchellenbergMasterDevice } = require("./devices/SchellenbergMasterDevice");
const { getDeviceCapabilities } = require("./devices/DeviceKindCapabilities");
const { ResponseCodes, ErrorCodes, NonRetryableErrorCodes } = require("./comunication/SmartFriendsProtocolCodes");
const { default: DeviceInfo, isDeviceId } = require("./comunication/comModel/responseBody/DeviceInfo");

const responseNames = new Map(Object.entries(ResponseCodes).map(([name, code]) => [code, name]));

class SchellenbergBridge {
	constructor(adapter, credentials) {
		this.adapter = adapter;
		this.ip = adapter.config.smartFriendsIP;
		this.port = adapter.config.smartFriendsPort;
		this.username = credentials.login;
		this.password = credentials.password;
		this.cSymbol = adapter.config.smartFriendsCSymbol;
		this.shcVersion = adapter.config.smartFriendsShcVersion;
		this.shApiVersion = adapter.config.smartFriendsShApiVersion;
		this.ignoreSslErrors = adapter.config.ignoreSslErrors || false;
		this.promiseQueue = [];
		this.deviceUpdates = new Map();
		this.initialUpdates = [];
		this.attempt = null;
		this.stopped = false;
		this.retryCounter = 0;
		this.deviceManager = new DeviceManager(this.adapter);
		this.deviceDefinitions = [];
		this.skippedDeviceIds = new Set();
		this.connectionStatus = commonDefines.ConnectionStatus.IDLE;
	}

	async Connect() {
		if (this.stopped || this.connectionStatus !== commonDefines.ConnectionStatus.IDLE) {
			return;
		}
		this.connectionStatus = commonDefines.ConnectionStatus.CONNECTING;
		const attempt = new AbortController();
		this.attempt = attempt;

		try {
			const socket = await SmartSocketFactory.default.createSocketAndLogin(
				this.adapter,
				this.ip,
				this.port,
				"CA.pem",
				this.username,
				this.password,
				this.cSymbol,
				this.shcVersion,
				this.shApiVersion,
				this,
				attempt.signal,
				this.ignoreSslErrors,
			);
			if (attempt.signal.aborted) {
				socket.close();
				return;
			}
			this.socket = socket;
			if (!this.loginResponse) {
				throw new Error("Missing login response");
			}

			const response = await this.requestDeviceLists(socket, this.loginResponse.sessionID, attempt.signal);
			if (attempt.signal.aborted) {
				return;
			}
			const parsed = AllNewDeviceInfos.default.fromObject(response.response);
			this.logInvalidDeviceInfos(response.response?.newDeviceInfos);
			this.prepareInventory(parsed);
			socket.startKeepAlive();
			await this.processAllNewDeviceInfos(parsed, attempt.signal);
			if (attempt.signal.aborted) {
				return;
			}
			await this.processInitialDeviceValues(parsed, attempt.signal);
			attempt.signal.throwIfAborted();
			await this.adapter.setAdapterConnectionState(true);
			if (!attempt.signal.aborted) {
				this.connectionStatus = commonDefines.ConnectionStatus.CONNECTED;
				this.retryCounter = 0;
				for (const update of this.initialUpdates.splice(0)) {
					this.handleUpdate(update);
				}
				this.adapter.log.info("Gateway connected and device lists synchronized.");
			}
		} catch (err) {
			if (attempt.signal.aborted) {
				return;
			}
			const rejected = NonRetryableErrorCodes.has(err?.response?.errorCode);
			if (rejected) {
				this.adapter.log.warn("Automatic reconnect stopped because the gateway rejected the login parameters.");
			} else {
				const stage = this.socket ? "device synchronization" : "connection or login";
				this.adapter.log.error(`Gateway ${stage} failed. Check gateway availability and settings.`);
			}
			await this.handleDisconnect(rejected);
		}
	}

	async requestDeviceLists(socket, sessionID, signal) {
		// A login timestamp is not a cursor for a previously synchronized inventory.
		const request = () =>
			socket.sendAndReceiveCommand(CommandFactory.default.createAllNewInfoCmd(new Date(0), "0", "0"), sessionID);
		this.adapter.log.debug("Requesting full device lists (getAllNewInfos, timestamp 0).");
		try {
			return await request();
		} catch (error) {
			if (signal.aborted || error?.response?.errorCode !== ErrorCodes.RELOAD_LISTS) {
				throw error;
			}
			this.adapter.log.warn("Gateway error 72: requesting full device lists once more in the same session.");
			return request();
		}
	}

	logInvalidDeviceInfos(entries) {
		if (!Array.isArray(entries)) {
			return;
		}
		for (const info of entries) {
			if (!DeviceInfo.isValid(info)) {
				const reason =
					typeof info?.deviceName !== "string" || !info.deviceName.trim()
						? "missing device name"
						: "invalid device metadata";
				this.adapter.log.debug(`Device ${diagnosticId(info?.deviceID)}: skipped - ${reason}.`);
				if (info && typeof info === "object") {
					this.adapter.log.debug(describeDevice(info)[0]);
				}
			}
		}
	}

	prepareInventory(parsed) {
		const standards = parsed.newCompatibilityConfiguration.compatibleRadioStandards;
		const received = standards.flatMap(standard => standard.compatibleDevices);
		// A reconnect may omit definitions and only supply values for known devices.
		const definitions = received.length ? received : this.deviceDefinitions;
		const hasDevice = parsed.newDeviceInfos.values.some(
			info =>
				this.deviceManager.getDevice(info.deviceID) ||
				definitions.some(def => def.deviceDesignation === info.deviceDesignation),
		);
		const hasKnownValue = parsed.newDeviceValues.values.some(entry => this.deviceManager.getDevice(entry.deviceID));
		if (!parsed.emptyInventory && !hasDevice && !hasKnownValue) {
			this.adapter.log.debug(
				`No usable inventory: ${parsed.newDeviceInfos.values.length} device entries, ${definitions.length} definitions, no matching device or known value.`,
			);
			for (const info of parsed.newDeviceInfos.values) {
				for (const line of describeDevice(info)) {
					this.adapter.log.debug(line);
				}
			}
			throw new Error("No usable gateway inventory");
		}
		this.deviceDefinitions = definitions;
		this.adapter.log.debug(`Loaded ${this.deviceDefinitions.length} device definitions`);
	}

	async processInitialDeviceValues(parsed, signal) {
		const values = parsed.newDeviceValues?.values ?? [];

		for (const value of values) {
			signal.throwIfAborted();
			await this.handleDeviceValue(value);
		}
	}

	async handleDeviceValue(deviceValue) {
		if (!deviceValue || deviceValue.deviceID == null) {
			this.adapter.log.debug("Invalid device value received, ignoring.");
			return;
		}

		if (
			this.skippedDeviceIds.has(String(deviceValue.deviceID)) &&
			!this.deviceManager.getDevice(deviceValue.deviceID)
		) {
			return;
		}
		await this.deviceManager.updateDeviceValue(deviceValue);
	}

	async handleDeviceInfo(info, signal) {
		if (!DeviceInfo.isValid(info)) {
			this.logInvalidDeviceInfos([info]);
			return;
		}

		if (!this.deviceManager.getDevice(info.deviceID)) {
			await this.processAllNewDeviceInfos({ newDeviceInfos: { values: [info] } }, signal, true);
		}
	}

	async processAllNewDeviceInfos(response, signal, incremental = false) {
		try {
			const deviceInfos = response.newDeviceInfos?.values ?? [];
			const masterIds = new Set();
			if (!incremental) {
				this.skippedDeviceIds.clear();
			}
			let supported = 0;

			// 1️⃣ Group child devices by master ID
			const deviceInfosByMaster = Object.create(null);
			for (const deviceInfo of deviceInfos) {
				const masterId = deviceInfo.masterDeviceID || deviceInfo.deviceID;
				masterIds.add(String(masterId));
				// Assign device definition dynamically
				deviceInfo.definition = this.deviceDefinitions.find(
					d => d.deviceDesignation === deviceInfo.deviceDesignation,
				);

				for (const line of describeDevice(deviceInfo)) {
					this.adapter.log.debug(line);
				}
				if (!deviceInfo.definition) {
					this.skippedDeviceIds.add(String(deviceInfo.deviceID));
					this.adapter.log.debug(
						`Device ${diagnosticId(deviceInfo.deviceID)}: skipped - ${describeSkip(deviceInfo)}.`,
					);
					continue;
				}

				if (!deviceInfosByMaster[masterId]) {
					deviceInfosByMaster[masterId] = [];
				}
				deviceInfosByMaster[masterId].push(deviceInfo);
			}

			// 2️⃣ Create master devices
			for (const [masterId, childDeviceInfos] of Object.entries(deviceInfosByMaster)) {
				const masterName = (childDeviceInfos[0].masterDeviceName || childDeviceInfos[0].deviceName).replace(
					/\${|}/g,
					"",
				);
				const masterDevice = new SchellenbergMasterDevice(this.adapter, masterId, masterName);
				let masterCreated = false;

				// 3️⃣ Create child devices under the master device
				for (const childDeviceInfo of childDeviceInfos) {
					signal.throwIfAborted();
					const capabilities = getDeviceCapabilities(childDeviceInfo.definition);

					// Only create devices with definable states.
					if (!capabilities.shouldBeCreated) {
						this.skippedDeviceIds.add(String(childDeviceInfo.deviceID));
						this.adapter.log.debug(
							`Device ${diagnosticId(childDeviceInfo.deviceID)}: skipped - ${describeSkip(childDeviceInfo)}.`,
						);
						continue;
					}

					if (!masterCreated) {
						await masterDevice.createMasterFolder();
						signal.throwIfAborted();
						masterCreated = true;
					}

					await this.deviceManager.createDevice({
						signal,
						id: childDeviceInfo.deviceID,
						name: childDeviceInfo.deviceName.replace(/\${|}/g, ""),
						deviceType:
							childDeviceInfo.deviceTypClient ?? childDeviceInfo.definition.deviceType?.kind ?? "unknown",
						designation: childDeviceInfo.deviceDesignation,
						definition: childDeviceInfo.definition,
						masterPrefix: `${commonDefines.AdapterDatapointIDs.Devices}.${masterId}`, // States unter Master-Ordner
					});

					this.skippedDeviceIds.delete(String(childDeviceInfo.deviceID));
					supported++;
				}
			}

			this.adapter.log[incremental ? "debug" : "info"](
				`Device discovery: ${deviceInfos.length} devices, ${masterIds.size} distinct masters, ${supported} supported devices, ${deviceInfos.length - supported} skipped.`,
			);
		} catch (error) {
			throw new Error("Device initialization failed", { cause: error });
		}
	}

	async handleDeviceUpdate(deviceUpdate) {
		try {
			await this.deviceManager.updateDevice(deviceUpdate.id, deviceUpdate);
		} catch {
			this.adapter.log.error(
				`Device ${diagnosticId(deviceUpdate?.id)}: update failed. Check ioBroker state access.`,
			);
		}
	}

	async handleDisconnect(manual = false) {
		if (this.stopped || (!manual && !this.attempt)) {
			return;
		}
		this.stopped = manual;
		this.attempt?.abort();
		this.initialUpdates.length = 0;
		this.deviceUpdates.clear();
		this.attempt = null;
		this.socket?.close();
		this.socket = null;
		this.loginResponse = null;
		for (const pending of this.promiseQueue.splice(0)) {
			pending.reject(new Error("Socket disconnected"));
		}
		if (this.reconnectTimer) {
			this.adapter.clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		this.connectionStatus = commonDefines.ConnectionStatus.IDLE;
		if (!manual) {
			this.scheduleReconnect();
		}
		try {
			await this.adapter.setAdapterConnectionState(false);
		} catch {
			this.adapter.log.error("Could not update gateway connection status. Check ioBroker connectivity.");
		}
	}

	handleMessage(data) {
		if (!data) {
			return;
		}

		let parsedResponse;

		try {
			parsedResponse = JSONResponse.default.fromJSONString(data);
		} catch {
			this.adapter.log.warn("Invalid JSON message ignored.");
			return;
		}

		if (!Number.isInteger(parsedResponse?.responseCode)) {
			this.adapter.log.debug("Invalid message received. Skipping...");
			return;
		}

		this.adapter.log.debug(
			`Gateway response code: ${parsedResponse.responseCode} (${responseNames.get(parsedResponse.responseCode) ?? "UNKNOWN"})`,
		);

		this.handleResponseCode(parsedResponse);
	}

	handleResponseCode(parsedResponse) {
		const responseHandlers = {
			[ResponseCodes.ERROR]: r => this.handleErrorResponse(r),

			[ResponseCodes.SUCCESS]: r => this.resolveNextPromise(r),

			[ResponseCodes.UPDATE]: r => this.handleUpdate(r),

			[ResponseCodes.NOTIFICATION]: r => this.handleSpecificResponseCode(r, ResponseCodes.NOTIFICATION),

			[ResponseCodes.TLS_CONNECTION_CLOSED]: _r =>
				this.reconnectWithWarn("TLS/SSL connection to the gateway has been closed."),

			[ResponseCodes.CONNECTION_TIMEOUT]: _r => this.reconnectWithWarn("Connection to the gateway timed out."),

			[ResponseCodes.NEW_COMPATIBILITY_CONFIGURATION]: _r => {},
			[ResponseCodes.NEW_LICENSE]: _r => {},
			[ResponseCodes.DISCONNECT_FINISHED]: _r => {},
			[ResponseCodes.SHOW_MODULE_INFO]: _r => {},
			[ResponseCodes.REMOTE_HOME_CONNECTION_FAILED]: _r => {},
			[ResponseCodes.LOGIN_FINISHED]: _r => {},
			[ResponseCodes.HOST_NOT_FOUND]: _r => {},
			[ResponseCodes.CONNECTION_REFUSED]: _r => {},
			[ResponseCodes.LOGIN_FINISHED_ALT]: _r => {},
			[ResponseCodes.CONNECTION_TIMEOUT_INFO]: _r => {},
		};

		const handler = responseHandlers[parsedResponse.responseCode];

		if (handler) {
			handler(parsedResponse);
		} else {
			this.adapter.log.warn(`Unknown gateway response code: ${parsedResponse.responseCode}`);
		}
	}

	handleSpecificResponseCode(parsedResponse, codeNumber) {
		const message = String(parsedResponse.responseMessage || "").toLowerCase();
		const isParallelLoginMessage = message.includes("mit dem gleichen login angemeldet");

		switch (codeNumber) {
			case ResponseCodes.NOTIFICATION:
				if (!isParallelLoginMessage) {
					return;
				}

				this.adapter.log.warn(
					"Connection was closed, because credentials were used to login on a different device or the official app.",
				);

				void this.handleDisconnect();
				break;
		}
	}

	handleErrorResponse(parsedResponse) {
		const errorCode = parsedResponse?.response?.errorCode;

		switch (errorCode) {
			case ErrorCodes.RELOAD_LISTS:
				this.adapter.log.debug("Gateway requested a list refresh (error 72).");
				break;

			case ErrorCodes.INVALID_CREDENTIALS:
				if (Number.isFinite(parsedResponse?.response?.remainingBlockDuration)) {
					this.adapter.log.error(
						`Login to the gateway is currently blocked. Please try again in ${parsedResponse.response.remainingBlockDuration} second(s)`,
					);
				}
				break;

			case ErrorCodes.INVALID_CONNECTION_PARAMETERS:
				this.adapter.log.error(
					"Login rejected by the gateway. Please verify the configured connection parameters, especially the configured CSymbol (usually includes a trailing letter).",
				);
				break;

			default:
				this.adapter.log.error(
					`Gateway returned error code: ${Number.isInteger(errorCode) ? errorCode : "unknown"}`,
				);
				break;
		}

		this.rejectNextPromise(parsedResponse);
	}

	reconnectWithWarn(message) {
		this.adapter.log.warn(message);
		void this.handleDisconnect();
	}

	scheduleReconnect() {
		if (this.connectionStatus === commonDefines.ConnectionStatus.WAITING_RETRY) {
			return;
		}

		const quickRetry = this.retryCounter < maxRetries;
		const delay = quickRetry ? reconnectInterval : retryInterval;

		if (quickRetry) {
			this.retryCounter++;
		}

		this.connectionStatus = commonDefines.ConnectionStatus.WAITING_RETRY;

		this.adapter.log.warn(
			quickRetry
				? `Reconnecting (try ${this.retryCounter} of ${maxRetries})...`
				: `Gateway not ready. Retrying in ${delay / 60000} minutes.`,
		);

		if (this.reconnectTimer) {
			this.adapter.clearTimeout(this.reconnectTimer);
		}

		this.reconnectTimer = this.adapter.setTimeout(() => {
			this.reconnectTimer = null;
			this.connectionStatus = commonDefines.ConnectionStatus.IDLE;
			return this.Connect();
		}, delay);
	}

	handleCommandTimeout(pending) {
		// Replies have no correlation ID. Skipping one FIFO entry could acknowledge the wrong command.
		if (this.promiseQueue.includes(pending)) {
			this.reconnectWithWarn("Gateway command timed out. Closing the session to prevent mismatched replies.");
		}
	}

	queueUpPromise(promise) {
		this.promiseQueue.push(promise);
	}

	rejectNextPromise(reason) {
		if (this.promiseQueue.length > 0) {
			const promise = this.promiseQueue.shift();
			if (promise) {
				promise.reject(reason);
			}
		}
	}

	resolveNextPromise(response) {
		if (this.promiseQueue.length > 0) {
			const promise = this.promiseQueue.shift();
			if (promise) {
				promise.resolve(response);
			}
		}
	}

	async handleLoginMessage(response) {
		if (response.sessionID && response.hardware && response.macAddress && response.shsVersion) {
			this.adapter.log.debug("Gateway login successful.");
			this.loginResponse = response;

			const gatewayPrefix = `${CommonDefines.AdapterDatapointIDs.Gateway}.`;
			await this.adapter.setStateAsync(
				gatewayPrefix + CommonDefines.AdapterStateIDs.HardwareName,
				response.hardware,
				true,
			);
			await this.adapter.setStateAsync(
				gatewayPrefix + CommonDefines.AdapterStateIDs.MacAddress,
				response.macAddress,
				true,
			);
		} else {
			this.adapter.log.error("Missing parameters in Login Message - Please report this to the developer!");
		}
	}

	sendCommand(command) {
		if (
			this.connectionStatus === commonDefines.ConnectionStatus.CONNECTED &&
			this.socket &&
			this.loginResponse?.sessionID
		) {
			this.socket.sendJSONCommand(command);
		} else {
			this.adapter.log.error("Login to the gateway was not successful yet. Ignoring command.");
		}
	}

	sendAndReceiveCommand(command) {
		if (
			this.connectionStatus === commonDefines.ConnectionStatus.CONNECTED &&
			this.socket &&
			this.loginResponse?.sessionID
		) {
			return this.socket.sendAndReceiveCommand(command, this.loginResponse.sessionID);
		}

		throw new Error("Gateway not ready");
	}

	handleUpdate(response) {
		const signal = this.attempt?.signal;
		const { responseMessage, response: data } = response;
		if (!signal || !isDeviceId(data?.deviceID) || !["newDeviceInfo", "newDeviceValue"].includes(responseMessage)) {
			return;
		}
		// Frames can follow the inventory reply in the same socket chunk.
		if (this.connectionStatus === commonDefines.ConnectionStatus.CONNECTING) {
			this.initialUpdates.push(response);
			return;
		}

		// Serialize only this device's updates, never gateway command replies or other devices.
		const key = String(data.deviceID);
		const previous = this.deviceUpdates.get(key) ?? Promise.resolve();
		const pending = previous
			.then(async () => {
				if (signal.aborted) {
					return;
				}
				if (responseMessage === "newDeviceInfo") {
					await this.handleDeviceInfo(data, signal);
				} else {
					await this.handleDeviceValue(data);
				}
			})
			.catch(() => {
				if (!signal.aborted) {
					this.adapter.log.error("Device update failed. Check ioBroker object and state access.");
				}
			})
			.finally(() => {
				if (this.deviceUpdates.get(key) === pending) {
					this.deviceUpdates.delete(key);
				}
			});
		this.deviceUpdates.set(key, pending);
	}
}
exports.SchellenbergBridge = SchellenbergBridge;
