import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";

const linkClass = "font-medium text-ink underline underline-offset-4";

/**
 * One line next to the Google sign-in button: what the app does with Google
 * data is on the privacy page (Google asks for the link where consent is given).
 * One message with tags, so each language orders and punctuates it itself.
 */
export default function LegalLinks() {
	const t = useTranslations("legal");
	return (
		<p className="text-xs text-muted">
			{t.rich("syncNote", {
				privacy: (chunks) => (
					<Link href="/privacy" className={linkClass}>
						{chunks}
					</Link>
				),
				terms: (chunks) => (
					<Link href="/terms" className={linkClass}>
						{chunks}
					</Link>
				),
			})}
		</p>
	);
}
