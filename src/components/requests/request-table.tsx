"use client";

import { useTranslations } from '@/lib/i18n/client'
import React, { useState, useMemo, useCallback, useRef } from "react";
import {
	ColumnDef,
	flexRender,
	getCoreRowModel,
	useReactTable,
} from "@tanstack/react-table";
import { format } from "date-fns";
import { FileText, Clock, Check, Archive } from "lucide-react";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { ArchiveRequestDialog } from "./archive-request-dialog";
import { StatusBadge } from "./status-badge";
import { RequestModalRouter } from "./request-modal-router";
import { RejectedBadge } from "./rejected-badge";
import {
	RequestCard,
	RequestCardsEmptyState,
} from "@/components/mobile/request-card";
import { ApprovalStatusBadge } from "./approval-status-badge";
import { UserAvatar } from "@/components/ui/user-avatar";
import { cn } from "@/lib/utils";

export type RequestListRow = {
	id: string;
	title: string;
	status: string;
	createdAt: Date;
	workRequisitionReceived?: boolean;
	requesterId: string;
	department: { name: string } | null;
	requester: { id: string; name: string } | null;
	_count: { fileAttachments: number };
	hasRejection?: boolean;
	engineerAssignments?: Array<{
		engineer: { id: string; name: string };
	}>;
	approvals?: Array<{
		id: string;
		status: "pending" | "approved" | "rejected";
		approver?: { name: string } | null;
		requiredApprover?: { name: string } | null;
		requiredLevel: number | null;
		order: number;
		approvedAt?: Date | null;
		isFinalApproval?: boolean;
		potentialApprovers?: { name: string }[] | null;
	}>;
};

interface RequestTableProps {
	initialData: RequestListRow[];
	onDataRefresh?: () => void;
	canArchive?: boolean;
	onArchived?: (requestId: string) => void;
}

export function RequestTable({
	initialData: data,
	onDataRefresh,
	canArchive = false,
	onArchived,
}: RequestTableProps) {
	const t = useTranslations();
	const [selectedRequestId, setSelectedRequestId] = useState<string | null>(
		null,
	);
	const [isModalOpen, setIsModalOpen] = useState(false);

	const [archiveTarget, setArchiveTarget] = useState<Pick<RequestListRow, "id" | "title"> | null>(null);
	const archiveTrigger = useRef<HTMLButtonElement | null>(null);
	const listRegion = useRef<HTMLDivElement | null>(null);
	const showArchive = canArchive && Boolean(onArchived);

	const renderArchiveButton = useCallback((request: RequestListRow, mobile = false) => (
		<Button
			type="button"
			variant="outline"
			size="sm"
			className={mobile ? "min-h-11" : undefined}
			aria-label={t('requests.archiveRequestLabel', { title: request.title })}
			onClick={(event) => {
				event.stopPropagation();
				archiveTrigger.current = event.currentTarget;
				setArchiveTarget({ id: request.id, title: request.title });
			}}
		>
			<Archive aria-hidden="true" className="mr-1.5 h-4 w-4" />
			{t('admin.archive')}
		</Button>
	), [t]);

	// Memoize event handler to prevent unnecessary re-renders
	const handleRowClick = useCallback((requestId: string) => {
		setSelectedRequestId(requestId);
		setIsModalOpen(true);
	}, []);

	const handleRowKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLTableRowElement>, requestId: string) => {
			if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
				event.preventDefault();
				handleRowClick(requestId);
			}
		},
		[handleRowClick],
	);

	// Memoize column definitions to prevent recreation on every render
	const columns: ColumnDef<RequestListRow>[] = useMemo(
		() => [
			{
				accessorKey: "title",
				header: t('requests.title'),
				size: 380,
				cell: ({ row }) => (
					<div className="relative flex min-w-0 items-center gap-2">
						<span
							aria-hidden
							className="absolute -left-2 top-1/2 h-8 w-[3px] -translate-y-1/2 rounded-full bg-blue-500 opacity-0 transition-all duration-200 ease-out group-hover/row:opacity-100 motion-safe:scale-y-0 motion-safe:group-hover/row:scale-y-100"
						/>
						<span className="line-clamp-2 break-words font-medium leading-5 transition-all duration-200 ease-out group-hover/row:text-gray-950 motion-safe:group-hover/row:translate-x-0.5 motion-reduce:transform-none">
							{row.getValue("title")}
						</span>
						{row.original.workRequisitionReceived && (
							<span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700 ring-1 ring-inset ring-sky-600/25">
								<Check className="h-2.5 w-2.5" strokeWidth={3.5} aria-hidden />
								WR
							</span>
						)}
						{row.original.hasRejection &&
							(row.original.status === "ImprovementRequest" ||
								row.original.status === "SentToEngineer") && (
								<RejectedBadge size="sm" showText={false} />
							)}
					</div>
				),
			},
			{
				accessorKey: "requester",
				header: t('requests.requester'),
				size: 150,
				cell: ({ row }) => (
					<span className="inline-block text-gray-500 transition-all duration-200 ease-out group-hover/row:text-gray-600 motion-safe:group-hover/row:translate-x-0.5 motion-reduce:transform-none">
						{row.original.requester?.name || "—"}
					</span>
				),
			},
			{
				accessorKey: "status",
				header: t('common.status'),
				size: 130,
				cell: ({ row }) => (
					<div className="flex min-w-0 items-center">
						<span className="inline-flex rounded-full transition-all duration-200 ease-out motion-safe:group-hover/row:translate-x-0.5 motion-safe:group-hover/row:shadow-sm motion-reduce:transform-none">
							<StatusBadge
								status={row.getValue("status") as any}
								hasRejection={
									row.original.hasRejection &&
									(row.original.status === "ImprovementRequest" ||
										row.original.status === "SentToEngineer")
								}
							/>
						</span>
					</div>
				),
			},
			{
				id: "approvalStatus",
				header: t('requests.approvalStatus'),
				size: 150,
				cell: ({ row }) => (
					<div className="flex items-center justify-center transition-all duration-200 ease-out motion-safe:group-hover/row:translate-x-0.5 motion-reduce:transform-none">
						<ApprovalStatusBadge
							key={`approvals-${row.original.id}-${row.original.approvals?.map((a) => a.status).join("-")}`}
							approvals={row.original.approvals || []}
							requestStatus={row.original.status}
							size="sm"
						/>
					</div>
				),
			},
			{
				id: "pic",
				header: "PIC",
				size: 140,
				cell: ({ row }) => {
					const assignments = row.original.engineerAssignments;
					if (!assignments || assignments.length === 0)
						return (
							<span className="inline-block text-gray-300 transition-all duration-200 ease-out group-hover/row:text-gray-500 motion-safe:group-hover/row:translate-x-0.5 motion-reduce:transform-none">
								—
							</span>
						);
					const visibleAssignments = assignments;
					const first = visibleAssignments.slice(0, 1)[0];
					const remainingCount = assignments.length - 1;
					return (
						<div
							className="flex min-w-0 items-center gap-1.5 transition-all duration-200 ease-out motion-safe:group-hover/row:translate-x-0.5 motion-reduce:transform-none"
							title={assignments.map((a) => a.engineer.name).join(", ")}
						>
							<UserAvatar
								name={first.engineer.name}
								size="md"
								className="shadow-sm"
							/>
							<span className="truncate text-sm text-gray-700 transition-colors duration-200 ease-out group-hover/row:text-gray-900">
								{first.engineer.name.split(" ")[0]}
								{remainingCount > 0 && (
									<span className="ml-1 text-gray-400">+{remainingCount}</span>
								)}
							</span>
						</div>
					);
				},
			},
			{
				accessorKey: "department",
				header: t('account.department'),
				size: 130,
				cell: ({ row }) => (
					<span className="inline-block text-gray-500 transition-all duration-200 ease-out group-hover/row:text-gray-600 motion-safe:group-hover/row:translate-x-0.5 motion-reduce:transform-none">
						{row.original.department?.name || "—"}
					</span>
				),
			},
			{
				accessorKey: "_count.fileAttachments",
				header: t('requests.files'),
				size: 70,
				cell: ({ row }) => {
					const count = row.original._count.fileAttachments;
					return count > 0 ? (
						<div className="flex items-center gap-1 text-gray-400 transition-all duration-200 ease-out group-hover/row:text-gray-500 motion-safe:group-hover/row:translate-x-0.5 motion-reduce:transform-none">
							<FileText className="h-4 w-4 flex-shrink-0" />
							<span>{count}</span>
						</div>
					) : null;
				},
			},
			{
				accessorKey: "createdAt",
				header: t('requests.created'),
				size: 130,
				cell: ({ row }) => {
					const date = new Date(row.getValue("createdAt"));
					return (
						<div className="flex items-center gap-1 whitespace-nowrap text-sm text-gray-400 transition-all duration-200 ease-out group-hover/row:text-gray-500 motion-safe:group-hover/row:translate-x-0.5 motion-reduce:transform-none">
							<Clock className="h-3 w-3 flex-shrink-0" />
							{format(date, "MMM d, yyyy")}
						</div>
					);
				},
			},
			...(showArchive ? [{
				id: "archive",
				header: t('requests.archiveActions'),
				size: 112,
				cell: ({ row }) => renderArchiveButton(row.original),
			} satisfies ColumnDef<RequestListRow>] : []),
		],
		[t, showArchive, renderArchiveButton],
	);

	const table = useReactTable({
		data,
		columns,
		getCoreRowModel: getCoreRowModel(),
		getRowId: (row) => row.id,
	});

	return (
		<div ref={listRegion} tabIndex={-1}>
			{/* Mobile card view */}
			<div className="md:hidden space-y-3">
				{data.length > 0 ? (
					data.map((request) => (
						showArchive ? (
							<div key={request.id} className="overflow-hidden rounded-lg border bg-card shadow-sm">
								<RequestCard request={request} onTap={handleRowClick} embedded />
								<div className="flex justify-end border-t px-3 py-1">
									{renderArchiveButton(request, true)}
								</div>
							</div>
						) : (
							<RequestCard key={request.id} request={request} onTap={handleRowClick} />
						)
					))
				) : (
					<RequestCardsEmptyState />
				)}
			</div>

			{/* Desktop table view */}
			<div className="hidden md:block border rounded-md">
				<Table className={cn("table-fixed", showArchive ? "min-w-[1332px]" : "min-w-[1220px]")}>
					<TableHeader>
						{table.getHeaderGroups().map((headerGroup) => (
							<TableRow key={headerGroup.id}>
								{headerGroup.headers.map((header) => (
									<TableHead
										key={header.id}
										style={{ width: header.getSize() }}
									>
										{header.isPlaceholder
											? null
											: flexRender(
													header.column.columnDef.header,
													header.getContext(),
												)}
									</TableHead>
								))}
							</TableRow>
						))}
					</TableHeader>
					<TableBody>
						{table.getRowModel().rows?.length ? (
							table.getRowModel().rows.map((row) => (
								<TableRow
									key={row.id}
									tabIndex={0}
									aria-label={t('requests.openRequest', { title: row.original.title })}
									className={cn(
										"group/row cursor-pointer transition-colors duration-200 ease-out hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500",
									)}
									onClick={() => handleRowClick(row.original.id)}
									onKeyDown={(event) =>
										handleRowKeyDown(event, row.original.id)
									}
								>
									{row.getVisibleCells().map((cell) => (
										<TableCell
											key={cell.id}
											className="h-[60px] py-3"
											style={{ width: cell.column.getSize() }}
										>
											{flexRender(
												cell.column.columnDef.cell,
												cell.getContext(),
											)}
										</TableCell>
									))}
								</TableRow>
							))
						) : (
							<TableRow>
								<TableCell
									colSpan={columns.length}
									className="h-24 text-center"
								>
									<div className="flex flex-col items-center justify-center text-gray-500">
										<FileText className="h-8 w-8 mb-2 opacity-50" />
										<p>{t('requests.noRequests')}</p>
										<p className="text-sm">
											{t('requests.createFirstRequest')}
										</p>
									</div>
								</TableCell>
							</TableRow>
						)}
					</TableBody>
				</Table>
			</div>

			{selectedRequestId && (
				<RequestModalRouter
					requestId={selectedRequestId}
					open={isModalOpen}
					onOpenChange={setIsModalOpen}
					onActionComplete={onDataRefresh}
				/>
			)}
			{showArchive && onArchived && (
				<ArchiveRequestDialog
					request={archiveTarget}
					onOpenChange={(open) => { if (!open) setArchiveTarget(null); }}
					onArchived={onArchived}
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						const trigger = archiveTrigger.current;
						if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus();
						else listRegion.current?.focus();
						archiveTrigger.current = null;
					}}
				/>
			)}
		</div>
	);
}
