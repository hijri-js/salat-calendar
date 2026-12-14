import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";

import Wizard from "@/features/wizard/wizard";
import AlternateLinks from "@/i18n/alternateLinks";
import { routing } from "@/i18n/routing";

/**
 * The wizard lives at /en and /ar; all state is client-side. Title,
 * description and alternate links are elements that React hoists into <head>
 * (a generateMetadata() that reads params is flagged by Partial Prefetching,
 * and each page owns its own, so the layout sets none).
 */
export default async function WizardPage({ params }: { params: Promise<{ locale: string }> }) {
	const { locale } = await params;
	if (!hasLocale(routing.locales, locale)) {
		notFound();
	}
	setRequestLocale(locale);
	const t = await getTranslations({ locale, namespace: "app" });
	return (
		<>
			<title>{t("title")}</title>
			<meta name="description" content={t("description")} />
			<AlternateLinks locale={locale} />
			<Wizard />
		</>
	);
}
