import createNextIntlPlugin from "next-intl/plugin";
import type { NextConfig } from "next";

// next-intl picks up src/i18n/request.ts by convention.
const withNextIntl = createNextIntlPlugin();

const isDev = process.env.NODE_ENV === "development";

// Canonical and hreflang links are baked into the static pages at build time.
if (process.env.NODE_ENV === "production" && !process.env.SITE_URL) {
	console.warn(
		"[salat-calendar] SITE_URL is not set: canonical and hreflang links will point at http://localhost:3000.",
	);
}

/**
 * Content Security Policy. Tested in PR 7 (plan §4.12): dropping
 * 'unsafe-inline' from `script-src` blocks Next's inline bootstrap and RSC
 * payload scripts (14 violations on /en); experimental SRI only covers external
 * files, and nonces need per-request rendering, which Next documents as
 * incompatible with static prerendering and would put every page render
 * on the Worker's small CPU budget. So inline scripts stay allowed, and the
 * defence is narrower: external scripts must be same-origin or Google's sign-in script, no `eval` in production,
 * `object-src 'none'`, and a token that lives only in memory.
 * Dev needs 'unsafe-eval' (React error overlays); production does not.
 */
const csp = [
	"default-src 'self'",
	`script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client${isDev ? " 'unsafe-eval'" : ""}`,
	"style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
	"frame-src https://accounts.google.com/gsi/",
	"img-src 'self' blob: data:",
	"font-src 'self'",
	// The city search runs in the browser against Open-Meteo (plan §2).
	"connect-src 'self' https://geocoding-api.open-meteo.com https://accounts.google.com/gsi/",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
	...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
	{ key: "Content-Security-Policy", value: csp },
	{ key: "X-Content-Type-Options", value: "nosniff" },
	{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
	{ key: "X-Frame-Options", value: "DENY" },
	// Geolocation stays allowed for this origin ("Use my location").
	{ key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), usb=(), geolocation=(self)" },
];

// Cache Components and Partial Prefetching are off on purpose: OpenNext's
// Cloudflare adapter (1.21) does not support them yet (every page 500s on the
// Worker; upstream PR opennextjs-cloudflare#1318). The app uses no `use cache`.
// Turn them back on once the adapter ships support.
const nextConfig: NextConfig = {
	poweredByHeader: false,
	async headers() {
		return [{ source: "/(.*)", headers: securityHeaders }];
	},
	cacheComponents: false,
	turbopack: {
		rules: {
			"*.css": {
				loaders: ["@tailwindcss/turbopack"],
				as: "*.css",
			},
		},
	},
};

export default withNextIntl(nextConfig);
