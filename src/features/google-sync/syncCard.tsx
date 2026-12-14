"use client";

/**
 * The "Sync to Google Calendar" card on the Get it step (plan §4.4, §6). The
 * button opens Google's popup at once (the script is already loaded); a
 * month-by-month progress bar follows, then a summary. As with the .ics
 * card, the button is never `disabled` while busy (focus would drop), and
 * results go to a polite live region.
 */
import { useLocale, useTranslations } from "next-intl";
import { CalendarSync, LoaderCircle } from "lucide-react";

import type { SyncConfig } from "@/lib/prayer-engine/types";
import { progressFraction } from "@/lib/sync/chunks";

import { isConfigured } from "@/lib/google/googleAuth";
import { useYearSync } from "./useYearSync";

interface SyncCardProps {
	config: SyncConfig;
	placeSet: boolean;
	/** id of the visible "pick a city" message, for aria-describedby. */
	problemId: string;
}

const STATUS_ID = "gsync-status";

export default function SyncCard({ config, placeSet, problemId }: SyncCardProps) {
	const t = useTranslations("gsync");
	const locale = useLocale();
	const { state, start } = useYearSync(config);
	const configured = isConfigured();
	const busy = state.status === "connecting" || state.status === "running";
	const number = new Intl.NumberFormat(`${locale}-u-nu-latn`);

	let label = t("connect");
	if (state.status === "connecting") {
		label = t("connecting");
	} else if (state.status === "running") {
		label = t("syncing");
	} else if (state.status === "paused") {
		label = state.reason === "token-expired" || state.reason === "scope-missing" ? t("reconnect") : t("retryMonth");
	} else if (state.status === "done") {
		label = t("syncAgain");
	}

	return (
		<article className="flex flex-col gap-3 bg-paper-raised p-5">
			<h3 className="text-lg">{t("heading")}</h3>
			<p className="text-sm text-muted">{t("body")}</p>
			<div className="mt-auto flex flex-col items-start gap-1.5 pt-2">
				<button
					type="button"
					disabled={!placeSet || !configured}
					aria-busy={busy}
					aria-describedby={placeSet ? STATUS_ID : problemId}
					onClick={() => void start()}
					className="btn btn-primary"
				>
					{busy ? (
						<LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
					) : (
						<CalendarSync aria-hidden className="size-4" />
					)}
					{label}
				</button>
				{state.status === "running" || state.status === "paused" ? (
					<div className="flex w-full flex-col gap-1">
						<div className="flex items-center gap-3">
							<progress className="ics-progress" value={state.doneDays} max={state.totalDays} aria-label={t("progressLabel")} />
							<span aria-hidden className="text-sm font-medium tabular-nums text-ink">
								{new Intl.NumberFormat(`${locale}-u-nu-latn`, { style: "percent" }).format(
									progressFraction(state.doneDays, state.totalDays),
								)}
							</span>
						</div>
						<p aria-hidden className="text-xs text-muted">
							{t("progress", { done: String(state.done), total: String(state.total) })}
						</p>
					</div>
				) : null}
				<div id={STATUS_ID} role="status" className="flex flex-col gap-1 text-xs text-muted">
					{!configured ? <p className="text-danger">{t("notConfigured")}</p> : null}
					{state.status === "paused" ? <p className="text-danger">{t(`paused.${state.reason}`)}</p> : null}
					{state.status === "authError" ? <p className="text-danger">{t(`auth.${state.code}`)}</p> : null}
					{state.status === "done" ? (
						<>
							<p>
								{t("summary", {
									created: number.format(state.totals.created),
									updated: number.format(state.totals.updated),
									deleted: number.format(state.totals.deleted),
									unchanged: number.format(state.totals.unchanged),
								})}
							</p>
							{state.totals.skipped > 0 ? <p>{t("skipped", { count: state.totals.skipped, countLatin: number.format(state.totals.skipped) })}</p> : null}
							{state.totals.failed > 0 ? (
								<p className="text-danger">{t("failed", { count: state.totals.failed, countLatin: number.format(state.totals.failed) })}</p>
							) : null}
							{state.usedLocal ? <p>{t("usedLocal")}</p> : null}
						</>
					) : null}
				</div>
			</div>
		</article>
	);
}
