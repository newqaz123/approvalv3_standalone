import { randomBytes } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { createPrompt, defaultPaths, fileExists, writeEnvBackupAtomically } from "./manage.mjs";
import { parseEnvText } from "./lib/env.mjs";

function publicOrigin(value) {
	if (!URL.canParse(value) || !/^https:\/\//i.test(value)) return null;
	const url = new URL(value);
	if (
		url.protocol !== "https:" || url.username || url.password ||
		url.pathname !== "/" || url.search || url.hash ||
		url.hostname === "approval.example.com" || url.hostname.includes("$")
	) return null;
	return url.origin;
}

async function setup() {
	const { envExample, envProduction } = defaultPaths;
	const template = await readFile(envExample, "utf8");
	const defaults = parseEnvText(template);
	const exists = await fileExists(envProduction);
	const original = exists ? await readFile(envProduction, "utf8") : "";
	// Previous versions of option 1 copied a template with different comments.
	const current = parseEnvText(original);
	if (Object.entries(current).some(([key, value]) => value && value !== defaults[key])) {
		console.log("Using existing .env.production. SMTP is optional.");
		return;
	}

	const prompt = createPrompt();
	let origin;
	try {
		while (!origin) {
			const answer = await prompt.ask("Public HTTPS URL (Enter to cancel): ");
			if (!answer) {
				process.exitCode = 2;
				return;
			}
			origin = publicOrigin(answer);
			if (!origin) console.log("Enter your HTTPS origin without a path or credentials.");
		}
	} finally {
		prompt.close();
	}

	const password = randomBytes(32).toString("hex");
	const databaseUrl = new URL(defaults.DATABASE_URL);
	databaseUrl.password = password;
	const settings = {
		AUTH_URL: origin,
		NEXTAUTH_URL: origin,
		NEXT_PUBLIC_APP_URL: origin,
		NEXTAUTH_SECRET: randomBytes(32).toString("hex"),
		CRON_SECRET: randomBytes(32).toString("hex"),
		POSTGRES_PASSWORD: password,
		DATABASE_URL: databaseUrl.href,
	};
	const configured = template.replace(/^([A-Z_]+)=.*$/gm, (line, key) =>
		Object.hasOwn(settings, key) ? `${key}="${settings[key]}"` : line,
	);
	if (exists) {
		if (await readFile(envProduction, "utf8") !== original) {
			throw new Error(".env.production changed during setup. Retry installation.");
		}
		const backup = await writeEnvBackupAtomically({ sourcePath: envProduction, envProductionPath: envProduction });
		const temporary = `${backup}.tmp`;
		await writeFile(temporary, configured, { mode: 0o600, flag: "wx" });
		await rename(temporary, envProduction);
	} else {
		await writeFile(envProduction, configured, { mode: 0o600, flag: "wx" });
	}
	console.log("Generated PostgreSQL and application secrets in .env.production. SMTP is optional.");
}

await setup();
