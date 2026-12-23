import { it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
	"src/components/requests/request-modal-router.tsx",
	"utf8",
);

it("creates a fresh stateful router for every selected request", () => {
	assert.match(
		source,
		/export function RequestModalRouter\(props: RequestModalRouterProps\) \{[\s\S]*?<RequestModalRouterContent[\s\S]*?key=\{props\.requestId\}[\s\S]*?\{\.\.\.props\}[\s\S]*?\/>[\s\S]*?\}/,
	);
	assert.match(source, /function RequestModalRouterContent\(/);
	assert.doesNotMatch(source, /key=\{(?:open|Date\.now\(\)|Math\.random\(\))/);
});

it("shows an accessible skeleton while the selected request loads", () => {
	assert.match(
		source,
		/import \{ RequestDetailSkeleton \} from ["']@\/components\/loading\/request-detail-skeleton["']/,
	);
	assert.match(source, /DialogDescription/);

	const loadingBlock =
		source.match(
			/if \(\(loading && !requestData\) \|\| loadingSheet === "dragging"\) \{[\s\S]*?\}\s*if \(!requestData\)/,
		)?.[0] ?? "";

	assert.match(
		loadingBlock,
		/<Dialog open=\{open\} onOpenChange=\{onOpenChange\}>/,
	);
	assert.match(loadingBlock, /<DialogContent/);
	assert.match(loadingBlock, /<DialogTitle>\{t\('requests\.loadingRequest'\)\}<\/DialogTitle>/);
	assert.match(loadingBlock, /<DialogDescription className="sr-only">/);
	assert.match(loadingBlock, /t\('requests\.loadingRequestDescription'\)/);
	assert.match(loadingBlock, /<RequestDetailSkeleton \/>/);
	assert.doesNotMatch(loadingBlock, /return null/);
});

it("keeps the loading sheet's height for this request only", () => {
	assert.match(source, /onSheetDragChange=\{setLoadingSheet\}/);
	assert.match(source, /if \(!open\) \{\s*setLoadingSheet\("resting"\)/);
	assert.match(
		source,
		/<DialogStartExpanded\.Provider value=\{loadingSheet === "expanded"\}>\s*\{modalContent\}\s*<\/DialogStartExpanded\.Provider>/,
	);
	const dialog = readFileSync("src/components/ui/dialog.tsx", "utf8");
	assert.match(dialog, /data-expanded=\{startExpanded \? "" : undefined\}/);
	assert.match(dialog, /<DialogStartExpanded\.Provider value=\{false\}>\s*\{children\}/);
});
