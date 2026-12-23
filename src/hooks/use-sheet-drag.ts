"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

const SHEET_DISMISS_DISTANCE = 60;
const SHEET_EXPAND_DISTANCE = 32;

export type SheetDragState = "resting" | "dragging" | "expanded";

export function useSheetDrag(
	onDismiss: () => void,
	onDragStateChange?: (state: SheetDragState) => void,
) {
	const drag = useRef<{
		pointerId: number;
		startX: number;
		startY: number;
		startHeight: number;
		distance: number;
		sheet: HTMLElement;
		stopTracking: () => void;
	} | null>(null);

	useEffect(() => () => drag.current?.stopTracking(), []);

	function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
		if (!event.isPrimary || event.button !== 0 || drag.current) return;
		const sheet = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
		if (!sheet) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		// WebKit can target the first move at the element under the finger
		// before capture takes effect. A fast swipe may have only that move.
		const doc = event.currentTarget.ownerDocument;
		doc.addEventListener("pointermove", moveDrag, true);
		drag.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			startHeight: sheet.getBoundingClientRect().height,
			distance: 0,
			sheet,
			stopTracking: () => doc.removeEventListener("pointermove", moveDrag, true),
		};
		sheet.dataset.dragging = "";
		onDragStateChange?.("dragging");
	}

	function moveDrag(event: PointerEvent) {
		const active = drag.current;
		if (active?.pointerId !== event.pointerId) return;
		const dy = event.clientY - active.startY;
		active.distance = Math.abs(dy) > Math.abs(event.clientX - active.startX) ? dy : 0;
		// Grow from the bottom on an upward pull. Translate the whole sheet
		// on the way down so the content and footer stay together.
		const { style } = active.sheet;
		if (active.distance < 0) {
			style.setProperty("--sheet-height", `${active.startHeight - active.distance}px`);
		} else {
			style.removeProperty("--sheet-height");
		}
		style.translate = `0 ${Math.max(0, active.distance)}px`;
	}

	function finishDrag(event: ReactPointerEvent<HTMLDivElement>) {
		const active = drag.current;
		if (active?.pointerId !== event.pointerId) return;
		drag.current = null;
		active.stopTracking();
		const { sheet, distance } = active;
		const released = event.type === "pointerup";
		if (released && distance <= -SHEET_EXPAND_DISTANCE) {
			sheet.dataset.expanded = "";
		}
		delete sheet.dataset.dragging;
		sheet.style.removeProperty("--sheet-height");
		sheet.style.removeProperty("translate");
		onDragStateChange?.(sheet.dataset.expanded === undefined ? "resting" : "expanded");
		// Only actual movement counts. A tap, a lost pointer or a Safari
		// toolbar shift at release must never discard a draft.
		if (released && distance > SHEET_DISMISS_DISTANCE) {
			onDismiss();
		}
	}

	return {
		onPointerDown: startDrag,
		onPointerUp: finishDrag,
		onPointerCancel: finishDrag,
		onLostPointerCapture: finishDrag,
	};
}
