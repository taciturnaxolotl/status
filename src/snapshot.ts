import { dayBucket, getDays, getLatest } from "./db";
import { getManifest } from "./manifest";
import { getOnline } from "./tailscale";
import type { Env, ServicesManifest, Snapshot } from "./types";

const KV_KEY = "snapshot:v2";

/** Three missed cron ticks. Past this a request rebuilds rather than serve it. */
export const STALE_SECONDS = 15 * 60;

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const readSnapshot = (env: Env) => env.KV.get<Snapshot>(KV_KEY, "json");

export async function refreshSnapshot(
	env: Env,
	manifest: ServicesManifest,
	previous: Snapshot | null,
): Promise<Snapshot> {
	const now = nowSeconds();
	const today = dayBucket(now);
	const [{ latest, last_check }, days, online] = await Promise.all([
		getLatest(env.DB),
		getDays(env.DB, today, previous?.today === today ? previous.days : undefined),
		getOnline(env, manifest),
	]);
	const snapshot: Snapshot = {
		generated_at: now,
		last_check,
		manifest,
		online: online ?? previous?.online ?? {},
		latest,
		today,
		days,
	};
	// A snapshot that can't be stored is still good to serve.
	await env.KV.put(KV_KEY, JSON.stringify(snapshot)).catch((err) => console.error("snapshot write failed", err));
	return snapshot;
}

/** What the cron built, rebuilt here only when missing or stale. */
export async function getSnapshot(env: Env): Promise<Snapshot> {
	const cached = await readSnapshot(env);
	if (cached && nowSeconds() - cached.generated_at < STALE_SECONDS) return cached;
	try {
		return await refreshSnapshot(env, await getManifest(cached?.manifest), cached);
	} catch (err) {
		// Stale numbers beat a 500 on a status page.
		if (!cached) throw err;
		console.error("snapshot rebuild failed, serving stale", err);
		return cached;
	}
}
