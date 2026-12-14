"use client";

/**
 * "Remove all" with a confirm dialog (plan §6). The dialog is the native
 * <dialog> opened with showModal(): the browser traps focus, closes on Esc,
 * and restores focus to the button. It states the count and that the user's
 * own events are untouched.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { LoaderCircle, Trash2 } from "lucide-react";

import { getActivity, subscribeToken } from "@/lib/google/tokenStore";
import { progressFraction } from "@/lib/sync/chunks";

import { useCleanup } from "./useCleanup";

interface CleanupButtonProps {
	target: "dedicated" | "primary";
}

const STATUS_ID = "cleanup-status";

export default function CleanupButton({ target }: CleanupButtonProps) {
	const t = useTranslations("cleanup");
	const locale = useLocale();
	const { state, begin, confirm, cancel } = useCleanup(target);
	const dialog = useRef<HTMLDialogElement>(null);
	const number = new Intl.NumberFormat(`${locale}-u-nu-latn`);
	const busy = state.status === "counting" || state.status === "running";
	// A year sync is writing to the same calendar: wait for it.
	const syncing = useSyncExternalStore(subscribeToken, () => getActivity() === "sync", () => false);

	useEffect(() => {
		const element = dialog.current;
		if (!element) {
			return;
		}
		if (state.status === "confirm" && !element.open) {
			element.showModal();
		} else if (state.status !== "confirm" && element.open) {
			element.close();
		}
	}, [state.status]);

	return (
		<div className="flex flex-col items-start gap-1.5">
			<button type="button" aria-busy={busy} aria-disabled={syncing} aria-describedby={STATUS_ID} onClick={() => void begin()} className="btn text-danger">
				{busy ? (
					<LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
				) : (
					<Trash2 aria-hidden className="size-4" />
				)}
				{state.status === "counting" ? t("counting") : state.status === "running" ? t("removing") : t("button")}
			</button>

			{state.status === "running" ? (
				<div className="flex w-full items-center gap-3">
					<progress className="ics-progress" value={state.deleted} max={Math.max(state.total, 1)} aria-label={t("progressLabel")} />
					<span aria-hidden className="text-sm font-medium tabular-nums text-ink">
						{new Intl.NumberFormat(`${locale}-u-nu-latn`, { style: "percent" }).format(progressFraction(state.deleted, state.total))}
					</span>
				</div>
			) : null}

			<div id={STATUS_ID} role="status" className="flex flex-col gap-1 text-xs text-muted">
				{state.status === "done" ? (
					<>
						<p>{t("done", { count: state.deleted, countLatin: number.format(state.deleted) })}</p>
						{state.calendarDeleted ? <p>{t("calendarRemoved")}</p> : null}
						{state.failed > 0 ? (
							<p className="text-danger">{t("failed", { count: state.failed, countLatin: number.format(state.failed) })}</p>
						) : null}
					</>
				) : null}
				{state.status === "nothing" ? <p>{t("nothing")}</p> : null}
				{state.status === "unknownCalendar" ? <p>{t("unknownCalendar")}</p> : null}
				{state.status === "paused" ? <p className="text-danger">{t(`paused.${state.reason}`)}</p> : null}
				{state.status === "authError" ? <p className="text-danger">{t(`auth.${state.code}`)}</p> : null}
			</div>

			<dialog
				ref={dialog}
				onClose={cancel}
				aria-labelledby="cleanup-dialog-title"
				className="m-auto w-[min(92vw,26rem)] rounded-2xl border border-line bg-paper-raised p-5 text-ink backdrop:bg-black/40"
			>
				<h4 id="cleanup-dialog-title" className="text-lg">
					{t("dialogTitle")}
				</h4>
				{state.status === "confirm" ? (
					<div className="mt-3 flex flex-col gap-2 text-sm">
						<p>
							{state.count > 0
								? t("dialogCount", { count: state.count, countLatin: number.format(state.count) })
								: t("dialogEmpty")}
						</p>
						<p className="text-muted">{t("dialogSafe")}</p>
						{target === "dedicated" ? <p className="text-muted">{t("dialogCalendar")}</p> : null}
					</div>
				) : null}
				<form method="dialog" className="mt-5 flex flex-wrap justify-end gap-2">
					<button type="submit" autoFocus className="btn">
						{t("cancel")}
					</button>
					<button
						type="button"
						onClick={() => void confirm()}
						className="btn border-danger text-danger"
					>
						{t("confirm")}
					</button>
				</form>
			</dialog>
		</div>
	);
}
