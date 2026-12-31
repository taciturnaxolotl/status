import type { Fleet } from "../fleet";
import { esc } from "../html";

const COLORS: Record<string, string> = {
	up: "#3cc068",
	degraded: "#f0ad4e",
	misconfigured: "#9b59b6",
	timeout: "#e05d44",
	partial: "#f0ad4e",
	down: "#e05d44",
	unknown: "#9f9f9f",
};

const STATUS_LABELS: Record<string, string> = {
	up: "operational",
	degraded: "degraded",
	misconfigured: "misconfigured",
	timeout: "timeout",
	partial: "partial",
	down: "down",
	unknown: "unknown",
};

// Verdana character width table at 11px (from shields.io)
const WIDTHS: Record<string, number> = {
	" ": 3.3, "!": 4.2, '"': 5.2, "#": 7.8, $: 6.3, "%": 9.5, "&": 7.6,
	"'": 2.8, "(": 4.2, ")": 4.2, "*": 6.3, "+": 7.8, ",": 3.5, "-": 4.4,
	".": 3.5, "/": 4.8, "0": 6.3, "1": 6.3, "2": 6.3, "3": 6.3, "4": 6.3,
	"5": 6.3, "6": 6.3, "7": 6.3, "8": 6.3, "9": 6.3, ":": 4.2, ";": 4.2,
	"<": 7.8, "=": 7.8, ">": 7.8, "?": 5.6, "@": 10.3, A: 7.3, B: 7.0,
	C: 6.7, D: 7.6, E: 6.2, F: 5.7, G: 7.6, H: 7.6, I: 4.2, J: 4.2,
	K: 7.0, L: 6.0, M: 8.9, N: 7.6, O: 7.6, P: 6.2, Q: 7.6, R: 7.0,
	S: 6.7, T: 6.2, U: 7.6, V: 7.0, W: 9.5, X: 6.5, Y: 6.2, Z: 6.7,
	a: 5.8, b: 6.5, c: 5.0, d: 6.5, e: 5.8, f: 3.9, g: 6.5, h: 6.5,
	i: 3.0, j: 3.6, k: 6.1, l: 3.0, m: 9.5, n: 6.5, o: 6.2, p: 6.5,
	q: 6.5, r: 4.6, s: 5.2, t: 4.2, u: 6.5, v: 5.8, w: 8.4, x: 5.6,
	y: 5.8, z: 5.0, "|": 4.2,
};

function textWidth(s: string): number {
	let w = 0;
	for (const c of s) w += WIDTHS[c] ?? 6.5;
	return w;
}

function textColorForBg(hex: string): string {
	const c = hex.replace("#", "");
	const r = parseInt(c.slice(0, 2), 16);
	const g = parseInt(c.slice(2, 4), 16);
	const b = parseInt(c.slice(4, 6), 16);
	const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
	return lum > 0.5 ? "#333" : "#fff";
}

interface BadgeData {
	label: string;
	status: string;
	value: string;
}

interface StyleOpts {
	style: "flat" | "for-the-badge";
	colorA: string;
	colorB: string;
	label?: string;
}

function parseStyleOpts(url: URL, status: string): StyleOpts {
	const colorA = parseColor(url.searchParams.get("colorA")) ?? "#555555";
	const colorB =
		parseColor(url.searchParams.get("colorB")) ??
		COLORS[status] ??
		COLORS.unknown;
	return {
		style:
			url.searchParams.get("style") === "for-the-badge"
				? "for-the-badge"
				: "flat",
		colorA,
		colorB,
		label: url.searchParams.get("label") ?? undefined,
	};
}

function parseColor(s: string | null): string | undefined {
	const hex = s?.replace(/^#/, "");
	if (!hex || !/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return undefined;
	return `#${hex.length === 3 ? hex.replace(/./g, "$&$&") : hex}`;
}

function renderBadge(data: BadgeData, opts: StyleOpts): string {
	const label = opts.label ?? data.label;
	return opts.style === "for-the-badge"
		? renderForTheBadge(label, data.value, opts.colorA, opts.colorB)
		: renderFlat(label, data.value, opts.colorA, opts.colorB);
}

function renderFlat(
	label: string,
	value: string,
	colorA: string,
	colorB: string,
): string {
	const pad = 20;
	const labelW = Math.round(textWidth(label) + pad);
	const valueW = Math.round(textWidth(value) + pad);
	const total = labelW + valueW;
	const labelX = labelW / 2;
	const valueX = labelW + valueW / 2;

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img">
  <title>${esc(label)}: ${esc(value)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r"><rect width="${total}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelW}" height="20" fill="${colorA}"/>
    <rect x="${labelW}" width="${valueW}" height="20" fill="${colorB}"/>
    <rect width="${total}" height="20" fill="url(#s)"/>
  </g>
  <g text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelX}" y="14" fill="${textColorForBg(colorA)}">${esc(label)}</text>
    <text x="${valueX}" y="14" fill="${textColorForBg(colorB)}">${esc(value)}</text>
  </g>
</svg>`;
}

function renderForTheBadge(
	label: string,
	value: string,
	colorA: string,
	colorB: string,
): string {
	const labelUp = label.toUpperCase();
	const valueUp = value.toUpperCase();
	const charW = 75;
	const pad = 240;
	const labelTL = labelUp.length * charW;
	const valueTL = valueUp.length * charW;
	const labelW = (labelTL + pad) / 10;
	const valueW = (valueTL + pad) / 10;
	const total = labelW + valueW;
	const labelX = labelW * 5;
	const valueX = (labelW + valueW / 2) * 10;
	const h = 28;

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${h}" role="img" aria-label="${esc(label)}: ${esc(value)}"><title>${esc(label)}: ${esc(value)}</title><g shape-rendering="crispEdges"><rect width="${labelW}" height="${h}" fill="${colorA}"/><rect x="${labelW}" width="${valueW}" height="${h}" fill="${colorB}"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="100"><text transform="scale(.1)" x="${labelX}" y="175" textLength="${labelTL}" fill="${textColorForBg(colorA)}">${esc(labelUp)}</text><text transform="scale(.1)" x="${valueX}" y="175" textLength="${valueTL}" fill="${textColorForBg(colorB)}" font-weight="bold">${esc(valueUp)}</text></g></svg>`;
}

function badgeResponse(url: URL, label: string, status: string, uptime: number | null, value?: string): Response {
	const text = value ?? [STATUS_LABELS[status], uptime !== null && `${uptime}%`].filter(Boolean).join(" ");
	return new Response(renderBadge({ label, status, value: text }, parseStyleOpts(url, status)), {
		headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=300" },
	});
}

export function handleBadge(fleet: Fleet, url: URL): Response {
	const [, , kind, ...rest] = url.pathname.split("/");
	if (!kind || (kind === "overall" && rest.length === 0)) {
		return badgeResponse(url, "infra", fleet.grade, fleet.uptime);
	}

	if (kind === "machine") {
		const machine = fleet.machines.find((m) => m.name === rest.join("/"));
		if (!machine) return new Response("Machine not found", { status: 404 });
		const plain = !machine.online ? "offline" : machine.uptime === null ? "online" : undefined;
		return badgeResponse(url, machine.name, machine.status, machine.uptime, plain);
	}

	// /badge/:id is the old spelling of /badge/service/:id.
	const name = kind === "service" ? rest.join("/") : [kind, ...rest].join("/");
	const service = fleet.machines.flatMap((m) => m.services).find((s) => s.name === name);
	return badgeResponse(url, name, service?.status ?? "unknown", service?.uptime ?? null);
}
