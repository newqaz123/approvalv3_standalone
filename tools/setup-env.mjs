import { randomBytes } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { createPrompt, defaultPaths, fileExists, writeEnvBackupAtomically } from "./manage.mjs";
import { parseEnvText } from "./lib/env.mjs";

function publicOrigin(value) {
	const hasHttps = /^https:\/\//i.test(value);
	if (!hasHttps && value.includes("://")) {
		return { error: "Only HTTPS is supported. Use https:// or enter just the domain." };
	}
	// Check the input before URL parsing can silently resolve a path like /../.
	const host = value.replace(/^https:\/\//i, "").replace(/\/$/, "");
	if (host.includes("@")) {
		return { error: "Remove the username and password from the URL." };
	}
	if (/[\\/?#]/.test(host)) {
		return { error: "Remove the path, query or fragment. Enter only the domain and optional port." };
	}
	const candidate = `https://${host}`;
	const invalid = { error: "Check the domain and port. Use a format like https://approval.example.com." };
	if (/[\s%]/.test(host) || host.endsWith(":") || !URL.canParse(candidate)) return invalid;
	const url = new URL(candidate);
	if (url.hostname === "approval.example.com") {
		return { error: "Replace the example domain with your own public domain." };
	}
	if (!url.hostname.startsWith("[")) {
		const labels = url.hostname.split(".");
		if (labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return invalid;
		if (!hasHttps && !host.includes(".")) {
			return { error: "Enter the full domain, e.g. approval.example.com." };
		}
	}
	return { origin: url.origin };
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
		console.log("Enter a domain like approval.example.com. We'll add https:// automatically.");
		while (!origin) {
			const answer = await prompt.ask("Public domain or HTTPS URL (Enter to cancel): ");
			if (!answer) {
				process.exitCode = 2;
				return;
			}
			const result = publicOrigin(answer);
			if (result.error) console.log(result.error);
			else origin = result.origin;
		}
		console.log(`Using ${origin}`);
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
