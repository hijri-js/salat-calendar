import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { LegalPage } from "@/features/legal";
import { routing } from "@/i18n/routing";

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
	const { locale } = await params;
	if (!hasLocale(routing.locales, locale)) {
		notFound();
	}
	return <LegalPage kind="privacy" locale={locale} />;
}
