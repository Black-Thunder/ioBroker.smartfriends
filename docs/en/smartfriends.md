# SmartFriends - User guide

## Prerequisites

To use this adapter correctly, the following preparations must be made:

- Gateway set up and IP address known
- (Recommended) Create a dedicated user for the adapter to avoid conflicts
- All devices to be controlled registered and configured on the gateway

### Supported devices

The adapter automatically creates the appropriate states based on the data reported by the gateway.
In principle, all device types should be supported.

Temporarily set the instance log level to `debug`, restart the instance and reproduce the problem. Look for the local device ID and `Device discovery`. The log shows technical capabilities, state mappings and reasons for skipped devices. The summary includes masters of skipped devices. For unfamiliar devices the log also shows available technical identifiers, radio standard, limits and up to twelve entries per switch or enum list. It counts discarded options without printing their free text. `missing` means absent metadata and `unknown` means withheld content. Periodic keepalives are visible only at `silly` level. For known buttons such as `up`, `down` and `stop`, debug logs include the state path and numeric command code. Review the actions this reveals before sharing. Restore the previous log level afterwards.

If any states are missing or incorrect, please open an issue with the relevant debug log excerpt. Remove personal data and credentials before sharing.

## Configuration

![Adapter settings](img/adapter_settings.png)

### Connection details

Here, you can configure the specific adapter instance. The login credentials (username and password) and the IP address of the SmartFriend gateway are required for proper functionality.

If the gateway port is missing, the adapter uses the default port (4300). Existing settings such as 4900 are preserved. The port must be an integer from 1 to 65535.

### Advanced options

These settings usually do not need to be changed as long as a SmartFriendsBox is used. If using another compatible gateway, the parameters must be adjusted accordingly. Open the SmartFriends app and follow these steps:

![Finding gateway parameters - Step 1](img/find_gateway_parameters_1.png)
![Finding gateway parameters - Step 2](img/find_gateway_parameters_2.png)

The adapter still connects to the configured IPv4 address. Before login it verifies the certificate chain against the bundled root CA by default. If the server certificate has a Subject Alternative Name (SAN) extension, it must list that address as an IP entry. Only when the extension is absent does the adapter check for the exact common name (CN) `homeserver` instead. Boxes with this certificate profile require no configuration changes. This shared name does not distinguish individual boxes.

If you see `ERR_TLS_CERT_ALTNAME_INVALID`, check the configured address and gateway certificate. A conflicting SAN is rejected even if the CN matches. The adapter never disables verification automatically.

**Ignore SSL errors** is off by default. Existing settings are preserved. Enabling this exception allows connections even if the chain or identity check fails. The adapter logs a warning because an attacker could impersonate the gateway.

## Objects

Once the adapter instance (X) is successfully (=green) started, devices and data from the gateway are retrieved.
For each supported device (Y), a separate object node is created. On the top level, all related functions are grouped under a master ID. Below that, child devices (Z1...N) are created per function.

When the gateway announces a new device, the adapter adds it automatically if a supported definition was loaded at connection time. No restart or configuration change is needed. Repeated announcements do not rename, move or remove existing devices.

When the adapter connects or reconnects, it updates existing states to match the gateway's current limits, units, options and button commands. This metadata update preserves state IDs, values, custom names and history settings.

### smartfriends.X.info

| id         | read | write | comment                                 |
| ---------- | :--: | :---: | --------------------------------------- |
| connection |  X   |   -   | Indicates the connection to the Gateway |

The adapter sets `connection` to `true` only after device synchronization succeeds. On error 72 it requests the lists once more in the same session. If synchronization still fails, it closes the connection. After three retries 10 seconds apart, it waits 30 minutes before each further attempt. Existing installations require no configuration changes.

The adapter processes valid devices even if initial values or translations are missing. An explicitly empty device list is valid. On reconnect, values for known devices can also be used without a device list. If the reply contains neither an explicit empty list nor usable device data, the adapter retries. Missing entries never cause existing objects to be deleted.

### smartfriends.X.gateway

| ID           | read | write | comment                         |
| ------------ | :--: | :---: | ------------------------------- |
| hardwareName |  X   |   -   | Name of the used gateway        |
| macAddress   |  X   |   -   | MAC address of the used gateway |

### smartfriends.X.device.Y.Z1...N.info

| ID          | read | write | comment                         |
| ----------- | :--: | :---: | ------------------------------- |
| designation |  X   |   -   | Device designation              |
| deviceName  |  X   |   -   | User-defined name of the device |
| typeClient  |  X   |   -   | Device type                     |

### smartfriends.X.device.Y.Z1...N.control

These states depend on the device type.

#### Control states (boolean)

Only `true` triggers a command. The adapter then resets the button to `false`.

| ID     | readable | writable | Note                    |
| ------ | :------: | :------: | ----------------------- |
| on     |    -     |    X     | Turn device on          |
| off    |    -     |    X     | Turn device off         |
| stop   |    -     |    X     | Stop the device         |
| up     |    -     |    X     | Move device up          |
| down   |    -     |    X     | Move device down        |
| toggle |    -     |    X     | Invert the device state |

#### Control states (number)

Position, brightness and target temperature remain unacknowledged (`ack: false`) until the gateway reports a value. The adapter acknowledges that value even if it differs from the request. Existing state IDs are unchanged.

| ID       | readable | writable | Note                                |
| -------- | :------: | :------: | ----------------------------------- |
| position |    X     |    X     | Move device to position N (0...100) |
