import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement, type PointerEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useSheetDrag, type SheetDragState } from "../../src/hooks/use-sheet-drag";

const read = (path: string) => readFileSync(path, "utf8");

describe("mobile Safari dialog sheet", () => {
	it("renders a bottom sheet on touch devices and centers dialogs on mouse devices", () => {
		const dialog = read("src/components/ui/dialog.tsx");

		// The shared coarse-pointer rule overrides the default card height.
		assert.match(dialog, /inset-x-0 bottom-0/);
		assert.match(dialog, /rounded-t-2xl/);

		// Sheet-vs-card is keyed to POINTER, not width: a phone in landscape
		// (844px) or pinch-zoomed out (980px) is still a touch device and must
		// keep the bottom sheet + handle. Mouse devices get the centered card.
		assert.match(dialog, /pointer-fine:inset-x-auto/);
		assert.match(dialog, /pointer-fine:bottom-auto/);
		assert.match(dialog, /pointer-fine:left-1\/2 pointer-fine:top-1\/2/);
		assert.match(
			dialog,
			/pointer-fine:-translate-x-1\/2 pointer-fine:-translate-y-1\/2/,
		);
		assert.doesNotMatch(dialog, /sm:inset-x-auto|sm:bottom-auto|sm:-translate/);
	});

	it("keeps caller size utilities authoritative on desktop", () => {
		/*
		 * tailwind-merge cannot dedupe `sm:max-w-lg` against a caller's
		 * unprefixed `max-w-5xl` — the sm: variant would win at desktop and
		 * squeeze every large modal into a 512px card. All caps must be
		 * unprefixed in the base so callers override them via cn().
		 */
		const dialog = read("src/components/ui/dialog.tsx");
		const bases = [
			...dialog.matchAll(/className=\{cn\(\s*\n?\s*"([^"]*)/g),
		].map((m) => m[1]);
		const base = bases.find((b) => b.includes("inset-x-0 bottom-0")) ?? "";

		assert.ok(/(?:^|\s)max-w-lg(?:\s|$)/.test(base), "unprefixed max-w-lg");
		assert.doesNotMatch(base, /sm:max-w-/);
		assert.doesNotMatch(base, /sm:max-h-/);
		assert.doesNotMatch(base, /sm:rounded-/);
		// Same tailwind-merge trap for pointer-fine variants.
		assert.doesNotMatch(base, /pointer-fine:max-w-/);
		assert.doesNotMatch(base, /pointer-fine:max-h-/);
	});

	it("adds a mobile-only drag handle to the sheet", () => {
		const dialog = read("src/components/ui/dialog.tsx");

		// Solid, visible pill that floats ABOVE sticky z-20 headers (p-0 modals)
		// and captures its own gesture.
		assert.match(
			dialog,
			/z-30[^"“]*pointer-fine:hidden|pointer-fine:hidden[^"“]*z-30/,
		);
		assert.match(dialog, /sticky top-0/);
		assert.match(dialog, /h-11 w-28 touch-none/);
		assert.match(dialog, /pointer-events-none h-1\.5 w-10/);
		assert.match(dialog, /bg-slate-300/);
		assert.match(dialog, /rounded-full/);
		assert.doesNotMatch(dialog, /muted-foreground\/30/);
		// Hidden only on pointer-fine (mouse) devices — never by width.
		assert.match(dialog, /pointer-fine:hidden/);
		assert.doesNotMatch(dialog, /sm:hidden/);
	});

	it("routes handle dismissal through Radix even when the dialog supplies its own close button", () => {
		const dialog = read("src/components/ui/dialog.tsx");

		assert.match(dialog, /useSheetDrag\(onDismiss, onSheetDragChange\)/);
		assert.match(dialog, /<DialogSheetHandle\s+onDismiss=\{\(\) => closeRef\.current\?\.click\(\)\}/);
		assert.match(dialog, /<DialogPrimitive\.Close\s+ref=\{closeRef\}\s+hidden=\{hideClose\}/);
		assert.match(dialog, /pointer-coarse:flex pointer-coarse:flex-col/);
	});

	it("uses Vaul's handle-only drag contract for the live follow-up drawer", () => {
		const followUp = read("src/components/dashboard/follow-up-dashboard.tsx");
		assert.match(followUp, /<Drawer\.Root\s+handleOnly/);
		assert.match(followUp, /useSheetDrag\(onDismiss\)/);
		assert.match(followUp, /<Drawer\.Handle\s+preventCycle\s+\{\.\.\.drag\}/);
	});

	it("opens every sheet at 70% of the usable viewport and expands to the safe top edge", () => {
		const followUp = read("src/components/dashboard/follow-up-dashboard.tsx");
		const dialog = read("src/components/ui/dialog.tsx");
		const css = read("src/app/globals.css");

		assert.match(dialog, /<DialogPrimitive\.Content\s+data-bottom-sheet/);
		assert.match(followUp, /<Drawer\.Content\s+data-bottom-sheet/);
		assert.match(css, /@media \(pointer: coarse\)\s*\{\s*\[role="dialog"\]\[data-bottom-sheet\]/);
		const sheet = css.match(/\[role="dialog"\]\[data-bottom-sheet\]\s*\{([^}]+)\}/)?.[1] ?? "";
		assert.match(sheet, /--sheet-full-height: calc\(100dvh - env\(safe-area-inset-top, 0px\)\)/);
		assert.match(sheet, /--sheet-rest-height: calc\(var\(--sheet-full-height\) \* 0\.7\)/);
		// A max-height alone lets shorter sheets open at different heights.
		assert.match(sheet, /^\s*height: var\(--sheet-height, var\(--sheet-rest-height\)\);/m);
		assert.match(sheet, /max-height: var\(--sheet-full-height\);/);
		assert.match(css, /\[data-bottom-sheet\]\[data-expanded\]\s*\{\s*--sheet-height: var\(--sheet-full-height\)/);
	});

	it("only mounts the dashboard drawer for touch input", () => {
		const followUp = read("src/components/dashboard/follow-up-dashboard.tsx");

		// Mounting is JS-gated on pointer type so the Vaul sheet and the desktop
		// aside are never both open at once. CSS-only hiding left the Vaul sheet
		// open and it stole pointer events from the visible list, so tapping a
		// request never opened the detail modal.
		assert.doesNotMatch(followUp, /md:hidden/);
		assert.match(followUp, /useMediaQuery\(["']\(pointer: fine\)["']\)/);
		assert.match(followUp, /\{!isFinePointer && \(/);
		assert.match(followUp, /\{isFinePointer && drawer && \(/);
	});

	it("lets dialog children shrink instead of overflowing the sheet", () => {
		const css = read("src/app/globals.css");
		const dialog = read("src/components/ui/dialog.tsx");

		// :where() keeps specificity at zero so utility classes still win.
		assert.match(css, /:where\(\[role="dialog"\]\s*\*\)\s*\{/);
		assert.match(css, /min-width:\s*0/);
		assert.match(css, /overflow-wrap:\s*break-word/);

		// Belt and braces: nothing may poke out of the sheet horizontally.
		assert.match(dialog, /overflow-x-hidden/);
	});
});

describe("bottom sheet drag gestures", () => {
	function setup(onDragStateChange?: (state: SheetDragState) => void) {
		let dismissals = 0;
		let captured: number | undefined;
		const sheet = {
			dataset: {} as Record<string, string>,
			getBoundingClientRect: () => ({ height: 460 }),
			style: {
				translate: "",
				properties: new Map<string, string>(),
				setProperty(key: string, value: string) { this.properties.set(key, value); },
				removeProperty(key: string) {
					if (key === "translate") this.translate = "";
					this.properties.delete(key);
				},
			},
		};
		const handle = {
			closest: () => sheet,
			ownerDocument: new EventTarget(),
			setPointerCapture: (id: number) => { captured = id; },
		};
		function pointer(type: string, dy = 0, dx = 0, pointerId = 1) {
			return {
				type, pointerId, isPrimary: pointerId === 1, button: 0,
				currentTarget: handle, clientX: 150 + dx, clientY: 100 + dy,
			} as unknown as PointerEvent<HTMLDivElement>;
		}
		let drag!: ReturnType<typeof useSheetDrag>;
		function Handle() {
			drag = useSheetDrag(() => { dismissals++; }, onDragStateChange);
			return null;
		}
		renderToStaticMarkup(createElement(Handle));
		drag.onPointerDown(pointer("pointerdown"));
		assert.equal(captured, 1);
		function move(dy: number, dx = 0, pointerId = 1) {
			// A single move delivered outside the handle must work in WebKit.
			handle.ownerDocument.dispatchEvent(Object.assign(new Event("pointermove"), {
				pointerId, clientX: 150 + dx, clientY: 100 + dy,
			}));
		}
		return { drag, pointer, move, sheet, dismissals: () => dismissals };
	}

	it("holds a loading sheet during a drag and only hands off the settled height", () => {
		const states: SheetDragState[] = [];
		const { drag, pointer, move } = setup((state) => states.push(state));
		move(-80);
		assert.deepEqual(states, ["dragging"]);
		drag.onPointerCancel(pointer("pointercancel"));
		assert.deepEqual(states, ["dragging", "resting"]);
		drag.onPointerDown(pointer("pointerdown"));
		move(-65);
		drag.onPointerUp(pointer("pointerup", -65));
		drag.onLostPointerCapture(pointer("lostpointercapture"));
		assert.deepEqual(states, ["dragging", "resting", "dragging", "expanded"]);
	});

	it("grows from the bottom, stays expanded, and closes on one downward drag", () => {
		const { drag, pointer, move, sheet, dismissals } = setup();
		move(-70);
		assert.equal(sheet.style.properties.get("--sheet-height"), "530px");
		assert.equal(sheet.style.translate, "0 0px");
		drag.onPointerUp(pointer("pointerup", -70));
		assert.equal(sheet.dataset.expanded, "");
		assert.equal(sheet.style.properties.size, 0);
		assert.equal(dismissals(), 0);
		drag.onPointerDown(pointer("pointerdown"));
		move(80);
		drag.onPointerUp(pointer("pointerup", 80));
		assert.equal(dismissals(), 1);
	});

	it("follows the captured finger and resets even when dismissal is blocked", () => {
		const { drag, pointer, move, sheet, dismissals } = setup();
		move(87);
		move(25, 0, 2);
		drag.onPointerUp(pointer("pointerup", 110, 0, 2));
		assert.equal(sheet.style.translate, "0 87px");
		assert.equal(dismissals(), 0);
		drag.onPointerUp(pointer("pointerup", 87));
		drag.onLostPointerCapture(pointer("lostpointercapture"));
		assert.equal(dismissals(), 1);
		assert.equal(sheet.style.translate, "");
		assert.equal(sheet.dataset.dragging, undefined);
	});

	it("ignores taps, release-only coordinate changes, small pulls, sideways and reversed drags", () => {
		for (const moves of [[], [[60]], [[70, 115]], [[-20]], [[-80, 110]], [[110], [4]], [[-70], [0]]]) {
			const { drag, pointer, move, sheet, dismissals } = setup();
			for (const [dy, dx] of moves) move(dy, dx);
			drag.onPointerUp(pointer("pointerup", 120));
			assert.equal(dismissals(), 0);
			assert.equal(sheet.dataset.expanded, undefined);
			assert.equal(sheet.style.properties.size, 0);
			assert.equal(sheet.style.translate, "");
		}
	});

	it("restores position without closing on cancellation or lost capture", () => {
		for (const cancel of ["onPointerCancel", "onLostPointerCapture"] as const) {
			const { drag, pointer, move, sheet, dismissals } = setup();
			move(cancel === "onPointerCancel" ? 110 : -110);
			drag[cancel](pointer(cancel === "onPointerCancel" ? "pointercancel" : "lostpointercapture"));
			drag.onPointerUp(pointer("pointerup", 110));
			assert.equal(sheet.dataset.expanded, undefined);
			assert.equal(sheet.style.properties.size, 0);
			assert.equal(sheet.style.translate, "");
			assert.equal(dismissals(), 0);
		}
	});
});

describe("mobile modal content budgets", () => {
	const scrollAreas = [
		["src/components/requests/approver-modal.tsx", "140"],
		["src/components/requests/request-resubmit-modal.tsx", "180"],
		["src/components/requests/submitter-modal.tsx", "180"],
		["src/components/requests/completed-request-modal.tsx", "260"],
		["src/components/requests/completed-solution-modal.tsx", "140"],
		["src/components/requests/completed-final-modal.tsx", "260"],
		["src/components/requests/final-approval-resubmit-modal.tsx", "180"],
		["src/components/requests/solution-modal.tsx", "140"],
		["src/components/requests/submit-final-approval-modal.tsx", "180"],
	] as const;

	for (const [file, offset] of scrollAreas) {
		it(`keeps the scroll area and footer inside the stable mobile sheet in ${file}`, () => {
			const source = read(file);

			// The flex body absorbs the space left after the actual header and
			// footer. A fixed mobile cap leaves the expanded sheet partly blank.
			assert.match(source, /min-h-0 flex-1 overflow-y-auto/);
			assert.doesNotMatch(source, /max-h-\[calc\(\d+svh-/);
			assert.match(
				source,
				new RegExp(`pointer-fine:max-h-\\[calc\\(90vh-${offset}px\\)\\]`),
			);
			assert.doesNotMatch(source, /style=\{\{\s*maxHeight:\s*["']calc\(90vh/);
		});
	}

	it("stacks the completed-final export footer on phones so Export Report stays on screen", () => {
		const source = read("src/components/requests/completed-final-modal.tsx");

		assert.match(
			source,
			/flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between/,
		);
		assert.match(source, /w-full sm:w-auto/);
	});

	it("stacks the completed-request footer so Submit Solution stays on screen", () => {
		const source = read("src/components/requests/completed-request-modal.tsx");
		const router = read("src/components/requests/request-modal-router.tsx");

		assert.match(
			source,
			/flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between/,
		);
		assert.match(source, /t\('requests\.submitSolution'\)[\s\S]*?w-full sm:w-auto|w-full sm:w-auto[\s\S]*?t\('requests\.submitSolution'\)/);
		assert.match(source, /onSubmitSolution/);
		assert.doesNotMatch(source, /canUserSubmitSolution/);
		assert.match(router, /allowActions && canAct\("SUBMIT_SOLUTION"\)/);
	});
});

describe("mobile Safari input zoom", () => {
	it("keeps the rich text editor at 16px on phones so iOS does not auto-zoom", () => {
		const editor = read("src/components/rich-text/rich-text-editor.tsx");
		const editorClass =
			editor.match(/class:\s*\n?\s*["']([^"']*)["']/)?.[1] ?? "";
		const tokens = editorClass.split(/\s+/);

		assert.ok(tokens.includes("text-base"));
		assert.ok(tokens.includes("md:text-sm"));
		assert.ok(!tokens.includes("text-sm"));
	});
});

describe("mobile Safari date filters", () => {
	const files = [
		"src/components/requests/request-filters.tsx",
	];

	for (const file of files) {
		it(`always renders native date inputs in ${file}`, () => {
			const source = read(file);

			assert.match(source, /type="date"/);
			assert.doesNotMatch(source, /showPicker/);
			assert.doesNotMatch(source, /type=\{filters\.date/);
		});

		it(`clips the native date control behind a matching filter box in ${file}`, () => {
			const source = read(file);

			// iOS date inputs keep an intrinsic width CSS cannot shrink. The visible
			// box must clip that chrome; the native input stays an invisible overlay
			// so the picker still works.
			assert.match(source, /date-filter-field/);
			assert.match(source, /overflow-hidden/);
			assert.match(source, /opacity-0/);
			assert.match(source, /absolute inset-0/);
		});
	}

	it("clips native date chrome inside the visible filter field", () => {
		const css = read("src/app/globals.css");

		assert.match(css, /\.date-filter-field\s*\{[^}]*overflow:\s*hidden/);
		assert.match(css, /clip-path:\s*inset\(0\)/);
		assert.match(
			css,
			/\.date-filter-field\s+input\[type="date"\]\s*\{[^}]*opacity:\s*0/,
		);
		assert.match(
			css,
			/input\[type="date"\]\s*\{[^}]*min-width:\s*0[^}]*max-width:\s*100%/,
		);
		assert.match(css, /-webkit-min-logical-width:\s*0/);
		assert.match(
			css,
			/input\[type="date"\]::-webkit-date-and-time-value\s*\{[\s\S]*?min-height:[\s\S]*?line-height:/,
		);
		// The edit fields themselves must stay on one line with no padding —
		// otherwise iOS wraps "16 Aug 2026" onto two lines and the box looks
		// taller than the sibling selects (WebKit renders these internals
		// even when the outer input has a fixed height).
		assert.match(css, /::-webkit-datetime-edit-fields-wrapper\s*\{/);
		assert.match(css, /white-space:\s*nowrap/);
		assert.match(
			css,
			/::-webkit-datetime-edit[^{]*\{[^}]*line-height:\s*1\.5rem/,
		);
	});
});

describe("attachment preview sheet budget", () => {
	it("keeps the file preview inside the mobile sheet instead of forcing vh heights", () => {
		const dialog = read("src/components/requests/file-preview-dialog.tsx");

		// The shared bottom sheet owns the height on touch devices; the preview
		// must not fight it with an unprefixed 88vh card or a 70vh iframe floor.
		assert.doesNotMatch(dialog, /(?<![-:\w])h-\[88vh\]/);
		assert.doesNotMatch(dialog, /(?<![-:\w])min-h-\[70vh\]/);

		// Desktop keeps its tall card. The document fills both mobile heights.
		assert.match(dialog, /pointer-fine:h-\[88vh\]/);
		assert.match(dialog, /pointer-fine:max-h-\[88vh\]/);
		assert.match(dialog, /pointer-coarse:h-full/);
		assert.match(dialog, /min-h-0 flex-1 overflow-auto/);
		assert.doesNotMatch(dialog, /max-h-\[calc\(92svh-180px\)\]/);
		assert.doesNotMatch(dialog, /min-h-\[60svh\]/);
		assert.match(dialog, /pointer-fine:min-h-\[70vh\]|pointer-fine:h-full/);
	});

	it("uses a compact document-first header on phones", () => {
		const dialog = read("src/components/requests/file-preview-dialog.tsx");

		// Filename clamps after two lines instead of pushing the document down.
		assert.match(dialog, /DialogTitle[^>]*line-clamp-2/);
		assert.match(dialog, /getFilePreviewTypeLabel/);
		assert.doesNotMatch(dialog, /file\?\.fileType \|\| previewKind/);

		// Download is a 44px icon in the header, not a full-width button.
		assert.match(dialog, /sr-only[\s\S]*?Download|Download[\s\S]*?sr-only/);
		assert.match(dialog, /h-11 w-11|size-11/);
		assert.doesNotMatch(dialog, /w-full sm:w-auto/);

		// This sheet owns Close so the default 16px X does not fight the title.
		assert.match(dialog, /hideClose/);
	});
});

describe("authentication mobile layout", () => {
	it("uses a shared dynamic viewport and bounds the illustration on short screens", () => {
		const card = read("src/components/auth/auth-card.tsx");
		assert.match(card, /min-h-dvh/);
		assert.match(card, /max-h-\[18dvh\]/);
		for (const route of ["sign-in"]) {
			assert.match(read(`src/app/(auth)/${route}/[[...${route}]]/page.tsx`), /<AuthCard\b/);
		}
	});
});

describe("middleware redirect origin", () => {
	it("builds redirects from request headers so proxies and dev ports stay on-host", () => {
		const middleware = read("src/middleware.ts");

		/*
		 * The origin must come from x-forwarded-host / host headers, never
		 * from req.url, whose origin Next dev synthesizes as localhost:3000
		 * regardless of the actual port — bouncing users to the wrong app.
		 */
		assert.match(middleware, /x-forwarded-host/);
		assert.match(middleware, /x-forwarded-proto/);
		assert.match(middleware, /"host"/);
		assert.doesNotMatch(middleware, /, req\.url\)/);
	});

	it("sends unauthenticated / visitors straight to the sign-in page", () => {
		const home = read("src/app/page.tsx");

		assert.match(home, /redirect\(['"]\/sign-in['"]\)/);
	});
});
