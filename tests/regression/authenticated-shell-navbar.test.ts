import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTranslator } from "@/lib/i18n/messages";

const read = (path: string) => readFileSync(path, "utf8");

const dashboardLayout = "src/app/(dashboard)/layout.tsx";
const adminLayout = "src/app/admin/layout.tsx";
const navigation = read("src/components/navigation/authenticated-navigation.tsx");

describe("authenticated shell and navigation", () => {
	it("defines one 1720px shell with the approved gutters", () => {
		const source = read("src/lib/authenticated-shell.ts");

		assert.match(source, /AUTHENTICATED_SHELL_CLASS/);
		for (const token of [
			"w-full",
			"max-w-[1720px]",
			"mx-auto",
			"px-4",
			"sm:px-6",
			"lg:px-8",
			"2xl:px-10",
		]) {
			assert.ok(source.includes(token), `missing ${token}`);
		}
	});

	it("scans shared lib constants so responsive shell utilities are generated", () => {
		assert.match(
			read("tailwind.config.ts"),
			/src\/lib\/\*\*\/\*\.\{js,ts,jsx,tsx,mdx\}/,
		);
	});

	it("uses the shared shell in every authenticated layout", () => {
		for (const path of [dashboardLayout, adminLayout]) {
			const source = read(path);
			assert.match(source, /AUTHENTICATED_SHELL_CLASS/);
			assert.doesNotMatch(source, /md:max-w-7xl/);
			const props = path === dashboardLayout ? " showBudgetMonitor={showBudgetMonitor}" : "";
			assert.ok(source.includes(`<AuthenticatedNavigation${props} />`), path);
		}
	});

	it("marks every authenticated main with the shared shell contract", () => {
		for (const path of [dashboardLayout, adminLayout]) {
			assert.match(read(path), /<main[^>]*data-auth-shell/);
		}
	});

	it("hands navigation from mobile to desktop at lg without a gap", () => {
		assert.match(navigation, /hidden lg:block/);
		assert.match(navigation, /<MobileNav /);
		assert.match(navigation, /<Navbar /);

		const mobileNav = read("src/components/mobile/mobile-nav.tsx");
		assert.match(mobileNav, /lg:hidden/);
		assert.doesNotMatch(mobileNav, /md:hidden/);
	});

	it("aligns the navbar to the same shell and keeps links keyboard-visible", () => {
		const source = read("src/components/navigation/navbar.tsx");

		assert.match(source, /AUTHENTICATED_SHELL_CLASS/);
		assert.doesNotMatch(source, /max-w-7xl/);
		assert.match(source, /min-h-\[44px\]/);
		assert.match(source, /focus-visible:/);
		assert.match(source, /aria-current=\{[^}]+\? ['"]page['"] : undefined\}/);
		assert.match(source, /data-auth-shell/);
	});

	it("keeps the pending badge inline and collapses secondary user metadata", () => {
		const source = read("src/components/navigation/navbar.tsx");

		assert.match(source, /aria-label=\{t\("nav\.pendingActionCount", \{ count: pendingCount \}\)\}/);
		assert.equal(createTranslator("en")("nav.pendingActionCount", { count: 2 }), "2 pending actions");
		assert.equal(createTranslator("th")("nav.pendingActionCount", { count: 2 }), "งานรอดำเนินการ 2 รายการ");
		assert.doesNotMatch(source, /absolute -right-1 -top-1/);
		assert.match(source, /data-user-secondary/);
		assert.match(source, /hidden 2xl:inline/);
		// Sign-out moved into the shared UserMenu used by both shells.
		const userMenu = read("src/components/navigation/user-menu.tsx");
		assert.match(userMenu, /callbackUrl: ['"]\/sign-in['"]/);
	});

	it("shows department and email in the secondary user line", () => {
		const source = read("src/components/navigation/navbar.tsx");

		assert.match(navigation, /\/api\/user\/department/);
		assert.match(navigation, /departmentName=\{department\?\.name \?\? null\}/);
		assert.match(
			source,
			/\{departmentName \? `\$\{departmentName\} \u2022 ` : ['"]{2}\}/,
		);
		assert.match(source, /\{user\?\.email\}/);
		assert.doesNotMatch(source, /charAt\(0\)\.toUpperCase\(\)/);
	});

	it("does not re-cap wide operational pages inside the shared shell", () => {
		const widePages = [
			"src/app/(dashboard)/dashboard/page.tsx",
			"src/app/(dashboard)/requests/my-actions/page.tsx",
			"src/app/(dashboard)/analytics/loading.tsx",
			"src/components/analytics/analytics-page.tsx",
			"src/app/admin/deleted-requests/page.tsx",
			"src/app/admin/retention/page.tsx",
			"src/app/admin/organization/page.tsx",
		];

		for (const path of widePages) {
			const source = read(path);
			assert.doesNotMatch(source, /className=["'][^"']*\bcontainer\b/);
			assert.doesNotMatch(source, /max-w-7xl/);
		}
	});

	it("keeps focused forms and detail pages narrow", () => {
		const focusedContracts = new Map([
			["src/app/(dashboard)/profile/page.tsx", "max-w-2xl"],
			["src/app/(dashboard)/change-password/page.tsx", "max-w-2xl"],
			["src/app/admin/templates/new/page.tsx", "max-w-2xl"],
			["src/app/admin/templates/[id]/page.tsx", "max-w-2xl"],
		]);

		for (const [path, token] of focusedContracts)
			assert.ok(read(path).includes(token));
	});

	it("keeps Approval Chain on the shared shell without a nested container cap", () => {
		const source = read("src/app/(dashboard)/approval-chain/page.tsx");
		assert.doesNotMatch(source, /className=["'][^"']*\bcontainer\b/);
		assert.doesNotMatch(source, /max-w-7xl/);
		assert.doesNotMatch(source, /HierarchyView/);
	});
});
