import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";

/** The page footer: privacy and terms, on every page. */
export default function SiteFooter() {
	const t = useTranslations("legal.footer");
	return (
		<footer className="mt-auto border-t border-line pt-4">
			<nav aria-label={t("label")} className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted">
				<Link href="/privacy" className="touch-target inline-flex min-h-10 items-center underline-offset-4 hover:text-ink hover:underline">
					{t("privacy")}
				</Link>
				<Link href="/terms" className="touch-target inline-flex min-h-10 items-center underline-offset-4 hover:text-ink hover:underline">
					{t("terms")}
				</Link>
			</nav>
		</footer>
	);
}
