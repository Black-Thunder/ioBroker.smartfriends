"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------
//Helper Class for promises
//modified from
//https://codereview.stackexchange.com/questions/105754/access-resolve-function-outside-of-a-javascript-promise
//--------------------------------------------------

class Deferred {
	/**
	 * @param {ioBroker.Adapter} adapter Timer owner
	 * @param {(resolve: (value?: unknown) => void, reject: (reason?: unknown) => void) => void} executor Starts the operation
	 * @param {number} [timeoutMs] Response deadline in milliseconds
	 * @param {(pending: Deferred) => void} [onTimeout] Called after timeout rejection
	 */
	constructor(adapter, executor, timeoutMs = 5000, onTimeout) {
		this.adapter = adapter;

		this.timeout = this.adapter.setTimeout(() => {
			this.reject("timeout");
			onTimeout?.(this);
		}, timeoutMs);

		this.promise = new Promise((resolve, reject) => {
			this._resolveSelf = resolve;
			this._rejectSelf = reject;
		});

		executor.call(this, this.resolve.bind(this), this.reject.bind(this));
	}

	then(onfulfilled, onrejected) {
		return this.promise.then(onfulfilled, onrejected);
	}

	catch(onrejected) {
		return this.promise.catch(onrejected);
	}

	finally(onfinally) {
		return this.promise.finally(onfinally);
	}

	resolve(val) {
		this.adapter.clearTimeout(this.timeout);
		this._resolveSelf(val);
	}

	reject(reason) {
		this.adapter.clearTimeout(this.timeout);
		this._rejectSelf(reason);
	}
}
exports.default = Deferred;
