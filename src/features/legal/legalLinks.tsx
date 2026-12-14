import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";

/**
 * One line next to the Google sign-in button: what the app does with Google
 * data is on the privacy page (Google asks for the link where consent is given).
 */
export default function LegalLinks() {
	const t = useTranslations("legal.syncNote");
	return (
		<p className="text-xs text-muted">
			{t("before")}{" "}
			<Link href="/privacy" className="font-medium text-ink underline underline-offset-4">
				{t("privacy")}
			</Link>{" "}
			{t("and")}{" "}
			<Link href="/terms" className="font-medium text-ink underline underline-offset-4">
				{t("terms")}
			</Link>
			.
		</p>
	);
}
