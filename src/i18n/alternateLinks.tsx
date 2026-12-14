/**
 * Canonical and hreflang links for one page, as elements: React hoists them
 * into <head>. Absolute URLs are required by search engines, so the public
 * origin comes from SITE_URL at build time (the pages are static).
 */
const SITE_URL = (process.env.SITE_URL || "http://localhost:3000").replace(/\/$/, "");

const LOCALES = ["en", "ar"] as const;

/** `path` is the page path after the locale, "" for the home page, "/privacy" for privacy. */
export default function AlternateLinks({ locale, path = "" }: { locale: string; path?: string }) {
	return (
		<>
			<link rel="canonical" href={`${SITE_URL}/${locale}${path}`} />
			{LOCALES.map((code) => (
				<link key={code} rel="alternate" hrefLang={code} href={`${SITE_URL}/${code}${path}`} />
			))}
		</>
	);
}
