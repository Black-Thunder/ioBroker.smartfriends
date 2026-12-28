# Older changes
## 1.3.6 (2026-03-13)

- (Black-Thunder) Connection and reconnection logic to the gateway was refactored
- (Black-Thunder) Additional irrelevant gateway messages are now ignored
- (Black-Thunder) Adapter requires admin version >=7.6.20 now


## 1.3.5 (2026-02-24)

- (Black-Thunder) Additional logging when connection parameters are incorrect was added
- (Black-Thunder) Validation of the adapter configuration in the GUI was added

## 1.3.4 (2026-01-21)

- (Black-Thunder) Additional irrelevant gateway messages are now ignored
- (Black-Thunder) Unknown gateway messages are now logged as warning instead of error

## 1.3.3 (2026-01-18)

- (Black-Thunder) Special characters in device definitions (e.g. "<>") are now correctly handled
- (Black-Thunder) Boolean values in device definitions are now correctly handled
- (Black-Thunder) Numeric sensor values are no longer rounded

## 1.3.2 (2026-01-13)

- (Black-Thunder) Creation of adapter objects was fixed

## 1.3.1 (2026-01-12)

- (Black-Thunder) Dependencies were updated

## 1.3.0 (2026-01-11)

- (Black-Thunder) Support for further device types was added
- (Black-Thunder) Umlauts in device names are now correctly parsed

## 1.2.0 (2026-01-09)

- (Black-Thunder) Timeout for initial device request was increased
- (Black-Thunder) Devices without defined device type are ignored
- (Black-Thunder) Refactored device handling and added support for further device types

## 1.1.0 (2025-12-28)

- (Black-Thunder) Refactored device handling: dynamic states, removed type whitelist, grouped devices under master ID
- (Black-Thunder) Handle device value updates now correctly

## 1.0.1 (2025-12-20)

- (Black-Thunder) Increased robustness when communicating with the gateway
- (Black-Thunder) Added new option to ignore certificate errors

## 1.0.0 (2025-12-18)

- (Black-Thunder) initial release
