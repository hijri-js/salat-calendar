"use client";

/**
 * The "Get it" step (plan §6): the Google sync and the .ics download. Until
 * a place is set, the reason is shown next to the buttons, not only to
 * screen readers. Two cards: the Google sync (PR 7) and the .ics download.
 */
import { useTranslations } from "next-intl";

import { SyncCard } from "@/features/google-sync";
import { DownloadCard } from "@/features/ics-export";
import { NavButtons } from "@/features/rules";

import { selectPlaceSet, useWizardConfig } from "./configStore";

const PROBLEM_ID = "getit-place-problem";

export default function GetIt({ onBack }: { onBack?: () => void }) {
	const t = useTranslations("getIt");
	const placeSet = useWizardConfig(selectPlaceSet);
	const config = useWizardConfig((s) => s.config);

	return (
		<section aria-labelledby="getIt-heading" className="flex flex-col gap-5">
			<h2 id="getIt-heading" className="text-(length:--text-title)">
				{t("heading")}
			</h2>

			{placeSet ? null : (
				<p
					id={PROBLEM_ID}
					className="flex items-center gap-2 rounded-lg bg-accent-wash px-3 py-2 text-sm font-medium text-accent-ink"
				>
					<span aria-hidden className="size-2 rounded-full bg-accent" />
					{t("pickACityFirst")}
				</p>
			)}

			<div className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))]">
				<SyncCard config={config} placeSet={placeSet} problemId={PROBLEM_ID} />
				<DownloadCard config={config} placeSet={placeSet} problemId={PROBLEM_ID} />
			</div>

			<NavButtons onBack={onBack} />
		</section>
	);
}
