import type { Env, ServicesManifest } from "./types";

interface TailscaleDevice {
	hostname: string;
	connectedToControl: boolean;
}

/** Which machines are on the tailnet, or null when Tailscale can't say. */
export async function getOnline(env: Env, manifest: ServicesManifest): Promise<Record<string, boolean> | null> {
	if (!env.TAILSCALE_API_KEY) return null;
	try {
		const res = await fetch("https://api.tailscale.com/api/v2/tailnet/-/devices?fields=default", {
			headers: { Authorization: `Bearer ${env.TAILSCALE_API_KEY}` },
			signal: AbortSignal.timeout(10_000),
		});
		if (!res.ok) throw new Error(`Tailscale API returned ${res.status}`);
		const { devices } = await res.json<{ devices: TailscaleDevice[] }>();
		const connected = new Map(devices.map((d) => [d.hostname.toLowerCase(), d.connectedToControl]));
		return Object.fromEntries(
			Object.entries(manifest).map(([name, m]) => [name, connected.get(m.tailscale_host.toLowerCase()) ?? false]),
		);
	} catch (err) {
		console.error("device lookup failed", err);
		return null;
	}
}
