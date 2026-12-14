import { getTranslations, setRequestLocale } from "next-intl/server";

import AlternateLinks from "@/i18n/alternateLinks";
import { Link } from "@/i18n/navigation";

import type { LegalDocument, LegalKind } from "./legalContent";
import SiteFooter from "./siteFooter";

/**
 * A privacy or terms page (plan §10, PR 9). Static: it only reads messages.
 * The text lives in messages/<locale>.json under `legal.<kind>` so both
 * languages stay side by side and a test can compare them.
 */
export default async function LegalPage({ kind, locale }: { kind: LegalKind; locale: string }) {
	setRequestLocale(locale);
	const t = await getTranslations({ locale, namespace: "legal" });
	const doc = t.raw(kind) as LegalDocument;

	return (
		<div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 pb-12 pt-4 sm:px-6 sm:pt-6">
			<title>{`${doc.title} · ${t("siteName")}`}</title>
			<meta name="description" content={doc.intro} />
			<AlternateLinks locale={locale} path={`/${kind}`} />
			<header className="border-b border-line pb-4">
				<Link href="/" className="font-semibold tracking-tight underline-offset-4 hover:underline">
					<span dir="ltr">{t("siteName")}</span>
				</Link>
			</header>
			<main className="flex flex-col gap-6">
				<h1 className="text-(length:--text-title)">{doc.title}</h1>
				<p className="text-sm text-muted">{doc.updated}</p>
				<p>{doc.intro}</p>
				{doc.sections.map((section) => (
					<section key={section.heading} className="flex flex-col gap-3">
						<h2 className="text-lg">{section.heading}</h2>
						{section.paragraphs?.map((text) => <p key={text}>{text}</p>)}
						{section.items ? (
							<ul className="flex list-disc flex-col gap-2 ps-6">
								{section.items.map((item) => (
									<li key={item.text}>
										{item.term ? (
											<>
												<code dir="ltr" className="break-all text-sm">{item.term}</code>{" "}
											</>
										) : null}
										{item.text}
									</li>
								))}
							</ul>
						) : null}
						{section.closing?.map((text) => <p key={text}>{text}</p>)}
					</section>
				))}
			</main>
			<SiteFooter />
		</div>
	);
}
