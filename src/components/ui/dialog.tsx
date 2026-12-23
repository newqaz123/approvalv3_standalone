"use client";

import { useTranslations } from '@/lib/i18n/client'
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { useSheetDrag, type SheetDragState } from "@/hooks/use-sheet-drag";
import { cn } from "@/lib/utils";

const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

// A loaded dialog can inherit the height of the placeholder it replaces.
const DialogStartExpanded = React.createContext(false);

const DialogOverlay = React.forwardRef<
	React.ElementRef<typeof DialogPrimitive.Overlay>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
	<DialogPrimitive.Overlay
		ref={ref}
		className={cn(
			"fixed inset-0 z-50 bg-black/80  data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
			className,
		)}
		{...props}
	/>
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

function DialogSheetHandle({ onDismiss, onSheetDragChange }: {
	onDismiss: () => void;
	onSheetDragChange?: (state: SheetDragState) => void;
}) {
	const drag = useSheetDrag(onDismiss, onSheetDragChange);

	return (
		<div aria-hidden="true" className="sticky top-0 z-30 flex h-8 shrink-0 justify-center bg-inherit pointer-fine:hidden">
			<div
				data-sheet-handle=""
				className="flex h-11 w-28 touch-none select-none items-center justify-center pb-3 cursor-grab active:cursor-grabbing"
				{...drag}
			>
				<span className="pointer-events-none h-1.5 w-10 rounded-full bg-slate-300" />
			</div>
		</div>
	);
}

const DialogContent = React.forwardRef<
	React.ElementRef<typeof DialogPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
		hideClose?: boolean;
		onSheetDragChange?: (state: SheetDragState) => void;
	}
>(({ className, children, hideClose = false, onSheetDragChange, ...props }, ref) => {
	const t = useTranslations();
	const closeRef = React.useRef<HTMLButtonElement>(null);
	const startExpanded = React.useContext(DialogStartExpanded);

	return (
		<DialogPortal>
			<DialogOverlay />
			<DialogPrimitive.Content
				data-bottom-sheet=""
				data-expanded={startExpanded ? "" : undefined}
				ref={ref}
				className={cn(
					"fixed inset-x-0 bottom-0 z-50 grid max-h-[92svh] w-full max-w-lg gap-4 overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-2xl pointer-fine:rounded-2xl border bg-background p-6 shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom pointer-fine:inset-x-auto pointer-fine:bottom-auto pointer-fine:left-1/2 pointer-fine:top-1/2 pointer-fine:-translate-x-1/2 pointer-fine:-translate-y-1/2 pointer-fine:data-[state=closed]:slide-out-to-left-1/2 pointer-fine:data-[state=closed]:slide-out-to-top-[48%] pointer-fine:data-[state=open]:slide-in-from-left-1/2 pointer-fine:data-[state=open]:slide-in-from-top-[48%]",
					"pointer-coarse:flex pointer-coarse:flex-col pointer-coarse:pt-0",
					className,
				)}
				{...props}
			>
				<DialogSheetHandle
					onDismiss={() => closeRef.current?.click()}
					onSheetDragChange={onSheetDragChange}
				/>
				<DialogStartExpanded.Provider value={false}>
					{children}
				</DialogStartExpanded.Provider>
				<DialogPrimitive.Close
					ref={closeRef}
					hidden={hideClose}
					className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground pointer-coarse:right-1 pointer-coarse:top-0 pointer-coarse:z-30 pointer-coarse:p-3.5"
				>
					<X className="h-4 w-4" />
					<span className="sr-only">{t('requests.close')}</span>
				</DialogPrimitive.Close>
			</DialogPrimitive.Content>
		</DialogPortal>
	);
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({
	className,
	...props
}: React.HTMLAttributes<HTMLDivElement>) => (
	<div
		className={cn(
			"flex flex-col space-y-1.5 text-center sm:text-left",
			className,
		)}
		{...props}
	/>
);
DialogHeader.displayName = "DialogHeader";

const DialogFooter = ({
	className,
	...props
}: React.HTMLAttributes<HTMLDivElement>) => (
	<div
		className={cn(
			"flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
			className,
		)}
		{...props}
	/>
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
	React.ElementRef<typeof DialogPrimitive.Title>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
	<DialogPrimitive.Title
		ref={ref}
		className={cn(
			"text-lg font-semibold leading-none tracking-tight",
			className,
		)}
		{...props}
	/>
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
	React.ElementRef<typeof DialogPrimitive.Description>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
	<DialogPrimitive.Description
		ref={ref}
		className={cn("text-sm text-muted-foreground", className)}
		{...props}
	/>
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
	Dialog,
	DialogStartExpanded,
	DialogPortal,
	DialogOverlay,
	DialogTrigger,
	DialogClose,
	DialogContent,
	DialogHeader,
	DialogFooter,
	DialogTitle,
	DialogDescription,
};
