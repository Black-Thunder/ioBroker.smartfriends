"use strict";

//--------------------------------------------------
//Copyright 2020 Pascâl Hartmann
//See LICENSE File
//--------------------------------------------------
const LanguageTranslation = require("./LanguageTranslation");
class NewLanguageTranslation {
	constructor(languageTranslationVersion, newTranslatedStrings) {
		this.languageTranslationVersion = languageTranslationVersion;
		this.newTranslatedStrings = newTranslatedStrings;
	}
	static fromObject(object) {
		const entries = Array.isArray(object?.newTranslatedStrings) ? object.newTranslatedStrings : [];
		return new NewLanguageTranslation(
			object?.languageTranslationVersion,
			entries.filter(entry => typeof entry?.key === "string").map(LanguageTranslation.default.fromObject),
		);
	}
}
exports.default = NewLanguageTranslation;
