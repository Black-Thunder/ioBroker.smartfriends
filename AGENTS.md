# AGENTS.md

Instructions for AI coding agents working on **ioBroker.smartfriends**, an existing adapter for local control of SmartFriends gateways and their devices without a cloud service. Adapted from the [ioBroker JavaScript template](https://github.com/ioBroker/ioBroker.example/blob/master/JavaScript/AGENTS.md).

Read this file completely before you change anything. ioBroker changes faster than your training data: when this file contradicts what you remember, this file wins. When you are not sure, read the linked documentation instead of guessing. Keep this file up to date when the project structure changes.

When unsure about ioBroker APIs or conventions, use the `iobroker-docs` MCP server (`search_adapter_development`) or the references below. Verify examples against the installed package types and this checkout. Never send credentials or raw gateway payloads to documentation services.

## Project

- Language: JavaScript (CommonJS), type-checked with TypeScript and JSDoc comments.
- Minimum Node.js version: 22. Keep compatibility with Node.js 22, js-controller >=7.2.2 and Admin >=7.9.0. Follow the existing CommonJS style, tabs and double quotes.

| Path                                                 | Purpose                                                                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `io-package.json`                                    | ioBroker metadata: name, titles, news, dependencies, default config (`native`), objects created on install |
| `package.json`                                       | npm metadata, dependencies and scripts                                                                     |
| `main.js`                                            | Adapter code, starts in `onReady()`                                                                        |
| `lib/adapter-config.d.ts`                            | Derives `this.config` from `typeof native` in `io-package.json`; do not duplicate fields manually          |
| `admin/jsonConfig.json`                              | Settings UI (jsonConfig), texts in `admin/i18n/<lang>.json`                                                |
| `lib/SchellenbergBridge.js`                          | Gateway session, response dispatch, device discovery and reconnects                                        |
| `lib/comunication/`                                  | TLS socket, commands, protocol codes and response models (keep the existing spelling)                      |
| `lib/helpers/`                                       | Shared IDs and device definition normalization                                                             |
| `lib/devices/`                                       | Device manager, capabilities, enum resolution and ioBroker objects                                         |
| `docs/en/smartfriends.md`, `docs/de/smartfriends.md` | English and German user guides                                                                             |
| `test/`                                              | Package tests and integration tests                                                                        |
| `.github/workflows/test-and-release.yml`             | CI: checks, tests on all supported Node.js versions and OSes, release to npm                               |

## Commands

Use `npm ci` for a clean install from the lockfile. On Windows, use `npm.cmd` if PowerShell blocks the npm script. There is no compilation step.

- `npm run check`: type-check the code.
- `npm run lint`: ESLint with `@iobroker/eslint-config`.
- `npm test`: unit tests and package tests (`package.json` and `io-package.json`).
- `npm run test:integration`: starts a real js-controller with the adapter and checks that it runs.
- `npm run translate`: translates new English texts into all languages (see below).
- `npm run release patch|minor|major`: creates a release. **Only when the user explicitly asks for it.**

### Definition of done

For code, configuration or dependency changes, run the following checks yourself before reporting success:

- `npm run check`
- `npm run lint`
- `npm test`
- `npm run test:integration`

Report failures and checks not run. For documentation-only changes, verify paths, commands, formatting and the diff instead.

For bigger changes, run the ioBroker repository checker in the project folder. It needs network access and the repository on GitHub:

```bash
npx @iobroker/repochecker https://github.com/Black-Thunder/ioBroker.smartfriends --local
```

## Never do this without an explicit request of the user

- Create a release, change the version, edit `common.news`, publish to npm, create git tags. npm versions cannot be reused.
- Push to the remote, open or comment on issues and pull requests, post in the forum, or add the adapter to the ioBroker repositories (latest/stable).
- Rename the adapter or change `common.name`. The name cannot be changed after the first release.
- Weaken checks to make them pass: no `eslint-disable`, `@ts-ignore`, `any` casts, skipped tests or changes of the CI workflow as a workaround. Fix the cause.
- Rewrite or reformat code that is not part of the task.
- Commit secrets: no API keys, passwords, tokens or personal data in code, tests, fixtures, logs or commits.
- Rewrite git history with `git commit --amend`, rebase, or force-push. These can destroy commits on shared branches; only do them when the user explicitly asks for it in clear words.

## SmartFriends behavior to preserve

- In `main.js`, keep compact mode and standalone startup working. Keep mutable connection state isolated per adapter instance.
- Prefer the central credentials store when `smartFriendsCredentialId` is set. Use legacy username/password only when no ID is configured, not after a managed credential error. Preserve change subscriptions and unsubscribe on unload.
- Keep TLS verification enabled by default. Preserve the explicit `ignoreSslErrors` opt-in and warning. Do not log login commands, hashes or full authentication responses.
- Distinguish temporary disconnects from rejected login parameters. Reuse the bridge's retry/backoff logic; do not retry rejected logins, create parallel reconnect timers or reconnect after intentional shutdown.
- For new device kinds, trace `DeviceDefinitions.js` → `DeviceKindCapabilities.js` → `SchellenbergDevice.js`. Extend `DeviceCapabilityRegistry.js` or `EnumKindResolver.js` where applicable rather than branching on display names. Check both incoming updates and outgoing commands through `DeviceManager.js` and `CommandFactory.js`.
- Preserve existing IDs, master/child paths, enum values, units and control semantics. Explain migrations affecting scripts, history or visualizations before changing these contracts.

## ioBroker rules

### Names and language

- Code, identifiers, comments, log messages, README and commit messages are in English. Other languages only come from the translation files.
- The repository is called `ioBroker.smartfriends`, the npm package `iobroker.smartfriends`.
- Object IDs: use stable IDs (serial numbers, device IDs), not display names that the user can change. A dot separates hierarchy levels and must not appear inside a part. Clean IDs built from external data with `name.replace(this.FORBIDDEN_CHARS, "_")` and prefer `A-Za-z0-9-_`.

### io-package.json and package.json

- Do not change `version` by hand; the release script updates `package.json`, `io-package.json`, `common.news` and the changelog together.
- Describe every user-visible change in `README.md` under `### __WORK IN PROGRESS__` outside the placeholder comment in the changelog section, one line per change. The release script turns it into the next version.
- Keep `common.dependencies` (`js-controller`) and `common.globalDependencies` (`admin`) as `>=` versions. Never add `iobroker.js-controller` or `@iobroker/plugin-sentry` as npm dependencies.
- Every config option needs a default value in `native`. Passwords, tokens and API keys go into **both** `encryptedNative` and `protectedNative`; js-controller decrypts them into `this.config` automatically.
- Naming: use `bind` and `v6bind` for the address the adapter listens on; use `ip` (or a similar name) for the **target** host or device the adapter connects to. Do not use `bind` for a remote IP.
- Keep `common.connectionType`, `common.dataSource` and `common.tier` correct when the adapter changes.
- Validate against the [io-package.json schema](https://raw.githubusercontent.com/ioBroker/ioBroker.js-controller/master/schemas/io-package.json).

### Objects and states

- Structure: `device` > `channel` > `state`, `folder` for other grouping. Create the parent objects before their children. A state is always a leaf, never a parent.
- Create objects once at startup with `setObjectNotExistsAsync()`, and use `extendObjectAsync()` to change parts of them. Do not use `setObject()` for existing objects, it overwrites what the user configured (custom settings, history, names). The functions `createState()`, `createChannel()` and `createDevice()` are deprecated.
- Every state needs `common.name`, `common.type`, `common.role`, `common.read` and `common.write`, plus `unit`, `min`, `max` and `states` where they apply.
- To replace the enum in `common.states` (allowed values for a state), call `extendObjectAsync()` with `common: { states: null }` first to clear the old list, then call `extendObjectAsync()` again with the new `states` object. Do not leave old keys merged with new ones.
- Use the most specific [state role](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/stateroles.md), never the generic `state` when a specific role exists. `value.*`, `indicator.*` and `sensor.*` are read-only (`write: false`); `level.*` and `switch.*` are writable; `button` is write-only (`read: false`).
- `ack`: values that come from the device or service are written with `ack: true`. A state change with `ack: false` is a command from the user or a script: keep the `devices.*.control.*` subscription and the missing-state/`ack` guard in `DeviceManager.handleStateChange()`. Never echo gateway updates back as commands or acknowledge a failed command as successful.
- Write a state only when its value changed, e.g. with `setStateChangedAsync()`.
- `main.js` creates `info.connection` dynamically in `initObjects()`. Use `setAdapterConnectionState()` to keep it and the instance connection flag in sync. Do not create a second definition.
- Remove only adapter-owned objects confirmed obsolete by the gateway. A partial response, login failure or disconnect does not prove a device was removed.
- See the [object schema](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/objectsschema.md) for all object types and their properties.

### Adapter code

- Talk to ioBroker only through the adapter object of `@iobroker/adapter-core`: no direct access to the databases or to the files of the ioBroker installation.
- `onUnload(callback)` must stop all timers, close all connections, sockets and servers, and call `callback()` in every case (use `try`/`finally`). It must finish quickly.
- Timers: use `this.setTimeout()`, `this.setInterval()`, `this.clearTimeout()` and `this.clearInterval()` instead of the global functions.
- Never call `process.exit()`, use `this.terminate()`.
- Use `async`/`await`. No synchronous file or network I/O while the adapter runs. Handle every rejected promise: unhandled rejections crash the adapter.
- Logging: `info` only for important events (start, connected, disconnected), details with `debug`. An error message says what failed and what the user can do. Never log passwords or tokens, not even with `debug`. Do not repeat the same error in every polling cycle.
- Polling: never more often than the data changes, the interval comes from the config with a sensible minimum. Schedule the next poll with `this.setTimeout()` after the current one has finished, so requests cannot pile up. Back off on errors and respect the rate limits of the API.
- HTTP requests: use the built-in `fetch()`. Do not use the deprecated `request` package.
- Files: store data in `utils.getAbsoluteInstanceDataDir(this)` or in the ioBroker file storage (`this.writeFileAsync()`). Never write into the adapter's own directory, it is replaced on every update.
- When the adapter answers messages (`common.messagebox`), answer with `this.sendTo(obj.from, obj.command, result, obj.callback)` and implement the [`help` message for AI agents](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterhelp.md).

### Admin UI

- The settings page is defined in `admin/jsonConfig.json` ([documentation](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterjsonconfig.md), [schema](https://raw.githubusercontent.com/ioBroker/ioBroker.admin/master/packages/jsonConfig/schemas/jsonConfig.json)). Do not create an HTML or React settings page.
- Labels are English texts and are translated through `admin/i18n/<lang>.json` (`"i18n": true`). Add new texts to `admin/i18n/en.json`, then run `npm run translate`.
- For a new option: add the field to `jsonConfig.json`, the default value to `native` in `io-package.json` and matching runtime validation in `main.js` where needed. Check the inferred type via `npm run check`. Secrets use `"type": "password"` and the lists `encryptedNative`/`protectedNative`.

### Translations, README and documentation

- ioBroker supports 11 languages: en, de, ru, pt, nl, fr, it, es, pl, uk, zh-cn. Write new texts in English and let `npm run translate` create the others; do not remove languages. You may also translate into all languages yourself; either way, every language file must be complete and not left in English by mistake.
- `npm run translate` is not always complete. After running it, check the non-English files for leftover English and translate those strings yourself or fix them with the user's help.
- Update both SmartFriends guides for changes to setup, supported devices or controls. Explain defaults and effects on existing installations.
- Put **developer** documentation (build from source, debugging, contributing) in `DEVELOPMENT.md`, not in `README.md`.
- `README.md` is in English: what the adapter does, which devices or services it supports, the configuration and the most important states. Preserve the changelog, acknowledgements and license sections.
- Do not add installation instructions that use npm git URLs, GitHub checkouts, or release `.tgz` archives in any project documentation, especially not in `README.md`. End users install released adapters through ioBroker Admin or the CLI (`iob add smartfriends`).
- If the README must mention installation at all, limit it to a short pointer to ioBroker Admin or `iob add smartfriends`.

### Dependencies

- Keep dependencies few and maintained, prefer Node.js built-ins and import them with the `node:` prefix (`node:fs`, `node:path`). Runtime packages go into `dependencies`, everything else into `devDependencies`.
- Install with `npm install <package>` so `package-lock.json` stays in sync, and commit both files.
- Do not upgrade major versions of `@iobroker/*` packages, TypeScript or ESLint as a side effect of another task.

### Tests

- Run unit tests with `npm run test:js` and package checks with `npm run test:package`. Add Mocha `*.test.js` files next to the code. `main.test.js` tests credential resolution with a mocked credential store.
- For device changes, use sanitized gateway fixtures to test discovery, value updates and command mapping. For connection changes, test rejected login, transient failure and unload with pending retries.
- `test/integration.js` uses `@iobroker/testing` to start the adapter in a real js-controller; add checks for new features there when it is practical.
- Tests never call real cloud services with real credentials: mock the socket and credential store. Do not operate physical devices in automated tests.

## Typical mistakes of AI agents in ioBroker adapters

- Writing `io-package.json`, the CI workflow or the ESLint configuration from memory instead of keeping the generated files.
- `role: "state"` everywhere, states without `type`, `read` or `write`, states created below other states, missing parent objects.
- Ignoring `ack`, or writing commands with `ack: true`.
- `setObject()` on every start, which deletes the user's settings of the object.
- Global `setTimeout()`/`setInterval()` that keep running after the adapter stopped, `process.exit()`.
- Passwords in plain text in `native` or in the log.
- A settings page in HTML when jsonConfig is used, languages hard-coded in the UI.
- Logging every polling cycle with `info`.
- A missing or outdated `info.connection`.
- Unsanitized object IDs from external data.
- Inventing APIs of js-controller, admin or `@iobroker/*` packages instead of looking them up.

## References

- Adapter development: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterdev.md
- Best practices: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/bestpractices.md
- State roles: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/stateroles.md
- Object schema: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/objectsschema.md
- jsonConfig: https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterjsonconfig.md
- Review checklist for new adapters: https://github.com/ioBroker/ioBroker.repositories/blob/master/REVIEW_CHECKLIST.md
- Repository checker: https://github.com/ioBroker/ioBroker.repochecker
- Testing: https://github.com/ioBroker/testing
- Dev server: https://github.com/ioBroker/dev-server
- Release script: https://github.com/AlCalzone/release-script
