/** Server-side entry point for the Google sync; imported by the API route only. */
export { createGoogleClient, GoogleApiError } from "@/lib/google/client";
export { syncMonth, type SyncMonthInput, type SyncMonthResult } from "./syncMonth";
