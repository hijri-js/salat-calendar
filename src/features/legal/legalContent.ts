/** Shape of the legal page text in messages/<locale>.json (`legal.privacy`, `legal.terms`). */
export type LegalKind = "privacy" | "terms";

export interface LegalItem {
	/** Shown in a code font, left to right (a scope name, a storage key). */
	term?: string;
	text: string;
}

export interface LegalSection {
	heading: string;
	paragraphs?: string[];
	items?: LegalItem[];
	/** Paragraphs shown after the list. */
	closing?: string[];
}

export interface LegalDocument {
	title: string;
	updated: string;
	intro: string;
	sections: LegalSection[];
}
