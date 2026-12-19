import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Loader2, type LucideIcon } from "lucide-react";
import { LanguageSelector } from "@/components/navigation/language-selector";

type AuthCardProps = {
	title: string;
	titleLang?: string;
	intro: string;
	prompt: string;
	href: "/sign-in" | "/sign-up";
	linkLabel: string;
	children: ReactNode;
};

export function AuthCard({ title, titleLang, intro, prompt, href, linkLabel, children }: AuthCardProps) {
	return (
		<main className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_top,#deebff,#f5f8fd_68%)] px-3 py-4 sm:px-4 sm:py-6">
			<div className="w-full max-w-[440px] overflow-hidden rounded-3xl border border-white bg-white shadow-[0_18px_60px_-22px_rgba(30,64,130,0.28),0_2px_6px_rgba(30,64,130,0.05)]">
				<header className="bg-gradient-to-b from-blue-100/80 to-white pb-6 text-center">
					<div aria-hidden="true" className="aspect-[440/130] max-h-[18dvh] bg-[url('/approval-document.svg')] bg-contain bg-center bg-no-repeat" />
					<h1 lang={titleLang} className="px-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
						{title}
					</h1>
					<p className="mt-2 px-4 text-sm text-slate-600">{intro}</p>
				</header>
				<div className="px-5 pb-6 sm:px-10 sm:pb-8">
					{children}
					<p className="mt-5 text-center text-sm text-slate-500">
						{prompt}{" "}
						<Link href={href} className="font-semibold text-blue-600 transition-colors hover:text-blue-700">
							{linkLabel}
						</Link>
					</p>
					<div className="mt-6 border-t border-slate-100 pt-4">
						<LanguageSelector placement="public" />
					</div>
				</div>
			</div>
		</main>
	);
}

type AuthFieldProps = ComponentProps<"input"> & {
	id: string;
	label: string;
	icon: LucideIcon;
};

export function AuthField({ id, label, icon: Icon, ...input }: AuthFieldProps) {
	return (
		<div className="space-y-2">
			<label htmlFor={id} className="block text-sm font-semibold text-slate-700">
				{label}
			</label>
			<div className="relative">
				<Icon aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
				<input
					id={id}
					name={id}
					required
					className="block w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-4 text-base text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 sm:text-sm"
					{...input}
				/>
			</div>
		</div>
	);
}

export function AuthSubmit({ loading, error, children }: {
	loading: boolean;
	error: string | null;
	children: ReactNode;
}) {
	return (
		<>
			{error && (
				<p role="alert" className="rounded-xl border border-red-100 bg-red-50 p-3 text-sm font-medium text-red-700">
					{error}
				</p>
			)}
			<button
				type="submit"
				disabled={loading}
				className="group flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
			>
				{loading && <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
				{children}
				{!loading && <ArrowRight aria-hidden="true" className="size-4 transition-transform motion-safe:group-hover:translate-x-0.5" />}
			</button>
		</>
	);
}
