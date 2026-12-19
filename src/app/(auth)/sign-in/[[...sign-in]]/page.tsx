"use client";

import { signIn } from "next-auth/react";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthCard, AuthField, AuthSubmit } from "@/components/auth/auth-card";
import { useTranslations } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { Mail, Lock } from "lucide-react";

export default function SignInPage() {
	const t = useTranslations();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<MessageKey | null>(null);
	const [loading, setLoading] = useState(false);
	const router = useRouter();
	const searchParams = useSearchParams();
	const requestedCallbackUrl = searchParams.get("callbackUrl");
	const callbackUrl =
		requestedCallbackUrl?.startsWith("/") &&
		!requestedCallbackUrl.startsWith("//")
			? requestedCallbackUrl
			: "/requests/my-actions";

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError(null);
		setLoading(true);

		try {
			const result = await signIn("credentials", {
				email,
				password,
				redirect: false,
			});

			if (result?.error) {
				setError("account.invalidCredentials");
			} else {
				router.push(callbackUrl);
				router.refresh();
			}
		} catch {
			setError("account.signInFailed");
		} finally {
			setLoading(false);
		}
	};

	return (
		<AuthCard
			title="Approval System"
			titleLang="en"
			intro={t("account.signInIntro")}
			prompt={t("account.noAccount")}
			href="/sign-up"
			linkLabel={t("account.createOne")}
		>
			<form method="post" onSubmit={handleSubmit} className="space-y-5">
				<AuthField
					icon={Mail}
					label={t("account.emailAddress")}
					id="email"
					type="email"
					autoComplete="email"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					placeholder="you@company.com"
				/>
				<AuthField
					icon={Lock}
					label={t("account.password")}
					id="password"
					type="password"
					autoComplete="current-password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					placeholder={t("account.enterPassword")}
				/>
				<AuthSubmit loading={loading} error={error && t(error)}>
					{loading ? t("account.signingIn") : t("account.signIn")}
				</AuthSubmit>
			</form>
		</AuthCard>
	);
}
