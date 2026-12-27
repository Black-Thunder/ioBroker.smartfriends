const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const packagePath = path.join(rootDir, "package.json");
const lockfilePath = path.join(rootDir, "package-lock.json");

const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
const lockfile = JSON.parse(fs.readFileSync(lockfilePath, "utf8"));

if (!packageJson.version) {
	throw new Error("Missing version in package.json");
}

if (lockfile.lockfileVersion !== 3 || !lockfile.packages?.[""]) {
	throw new Error("Unsupported package-lock.json structure");
}

const previousVersion = lockfile.version;
const newVersion = packageJson.version;

lockfile.version = newVersion;
lockfile.packages[""].version = newVersion;

fs.writeFileSync(lockfilePath, `${JSON.stringify(lockfile, null, 2)}\n`, "utf8");

console.log(`Lockfile version updated: ${previousVersion} -> ${newVersion}`);
