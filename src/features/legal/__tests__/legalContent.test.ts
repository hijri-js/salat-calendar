import { describe, expect, it } from "vitest";

import ar from "../../../../messages/ar.json";
import en from "../../../../messages/en.json";
import { SETTINGS_KEY } from "@/features/wizard";
import { CALENDAR_ID_KEY } from "@/lib/google/calendarMemory";
import { SCOPES } from "@/lib/google/googleAuth";
import type { LegalDocument } from "../legalContent";

const locales = { en: en.legal, ar: ar.legal };
const kinds = ["privacy", "terms"] as const;

function allText(doc: LegalDocument): string {
	return JSON.stringify(doc);
}

describe("legal pages text", () => {
	it.each(kinds)("%s has the same structure in English and Arabic", (kind) => {
		const shape = (doc: LegalDocument) =>
			doc.sections.map((s) => [s.paragraphs?.length ?? 0, s.items?.map((i) => i.term ?? null) ?? [], s.closing?.length ?? 0]);
		expect(shape(locales.ar[kind] as LegalDocument)).toEqual(shape(locales.en[kind] as LegalDocument));
	});

	it.each(Object.keys(locales))("%s uses Latin digits only", (locale) => {
		const text = JSON.stringify(locales[locale as keyof typeof locales]);
		expect(text).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
	});

	it.each(Object.keys(locales))("%s privacy page names every scope the app can request", (locale) => {
		const privacy = allText(locales[locale as keyof typeof locales].privacy as LegalDocument);
		for (const scope of Object.values(SCOPES)) {
			expect(privacy).toContain(scope);
		}
	});

	it.each(Object.keys(locales))("%s privacy page names the browser storage keys the code uses", (locale) => {
		const privacy = allText(locales[locale as keyof typeof locales].privacy as LegalDocument);
		expect(privacy).toContain(SETTINGS_KEY);
		expect(privacy).toContain(CALENDAR_ID_KEY);
	});

	it.each(Object.keys(locales))("%s privacy page names the third parties and the Limited Use policy", (locale) => {
		const privacy = allText(locales[locale as keyof typeof locales].privacy as LegalDocument);
		for (const name of ["AlAdhan", "Open-Meteo", "Google", "Cloudflare", "api-services-user-data-policy"]) {
			expect(privacy).toContain(name);
		}
	});
});
