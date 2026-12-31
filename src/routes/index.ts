import { dayGrade, LABELS, problems, uptime, type Fleet, type Problem, type ServiceView } from "../fleet";
import { esc } from "../html";
import { STALE_SECONDS } from "../snapshot";
import type { DayCount, Snapshot } from "../types";
import { COMMIT_SHA } from "../version";
import { COLORS, faviconSvg } from "./favicon";
import { CSS } from "./style";

function ago(seconds: number): string {
	if (seconds < 60) return "moments";
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
	if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
	return `${Math.floor(seconds / 86400)}d`;
}

const pct = (n: number | null) => (n === null ? "—" : `${n.toFixed(2)}%`);

function date(bucket: number): string {
	return new Date(bucket * 86400_000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** 90 days as one SVG, with neighbouring days of the same grade merged. */
function history(className: string, days: DayCount[], today: number, label: string): string {
	const first = today - days.length + 1;
	const rects: string[] = [];
	for (let start = 0; start < days.length; ) {
		const grade = dayGrade(days[start]);
		let end = start + 1;
		while (end < days.length && dayGrade(days[end]) === grade) end++;
		const span = end - start === 1 ? date(first + start) : `${date(first + start)} to ${date(first + end - 1)}`;
		const detail = grade === "none" ? "no checks" : `${pct(uptime(days.slice(start, end)))} up`;
		rects.push(
			`<rect class="${grade}-day" x="${start}" width="${end - start}" height="1"><title>${span}: ${detail}</title></rect>`,
		);
		start = end;
	}
	return `<svg class="${className}" viewBox="0 0 ${days.length || 1} 1" preserveAspectRatio="none" role="img" aria-label="${esc(label)}, last 90 days">${rects.join("")}</svg>`;
}

function problemLine(p: Problem, now: number): string {
	const detail = p.kind === "host" ? p.detail : p.since === null ? "" : `for ${ago(now - p.since)}`;
	return `<div class="incident-banner"><div class="incident-header"><span class="${p.grade}">${esc(p.name)}</span>${p.what}<span class="incident-time">${esc(detail)}</span></div></div>`;
}

function serviceRow(s: ServiceView, today: number): string {
	const checks = s.monitored
		? `${history("history", s.days, today, s.name)}<span class="uptime">${pct(s.uptime)}</span><span class="latency">${s.latency_ms === null ? "—" : `${s.latency_ms}ms`}</span>`
		: `<span class="latency">no health check</span>`;
	return `<div class="service">
  <div class="svc-left">
    <span class="dot ${s.status}" title="${s.status}"></span>
    <span class="svc-name"><a href="${esc(s.url)}" title="${esc(s.description)}">${esc(s.name)}</a></span>
  </div>
  <div class="svc-right">${checks}</div>
</div>`;
}

function renderIndex(fleet: Fleet, snapshot: Snapshot, now: number): string {
	const servers = fleet.machines.filter((m) => m.type === "server");
	const clients = fleet.machines.filter((m) => m.type === "client");
	const broken = problems(servers).map((p) => problemLine(p, now));
	const age = snapshot.last_check === null ? null : now - snapshot.last_check;
	const checked = age === null ? "no checks yet" : `updated ${ago(age)} ago`;

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>infra.dunkirk.sh</title>
<meta name="description" content="${LABELS[fleet.grade]}">
<meta property="og:title" content="infra.dunkirk.sh">
<meta property="og:description" content="${LABELS[fleet.grade]}">
<meta property="og:image" content="https://l4.dunkirk.sh/i/fxRXrFoB2OgE.png">
<meta property="og:url" content="https://infra.dunkirk.sh">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="${COLORS[fleet.grade]}">
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(faviconSvg(fleet.grade))}">
<style>${CSS}</style>
</head>
<body>
<main>
${history("uptime-bar", fleet.days, snapshot.today, "All services")}
<h1>infra.dunkirk.sh</h1>
<p class="overall"><span class="dot ${fleet.grade}" title="${fleet.grade}"></span>${LABELS[fleet.grade]}<span class="uptime-pct"> at ${pct(fleet.uptime)}</span></p>
${broken.length > 0 ? `<div class="incidents">\n${broken.join("\n")}\n</div>` : ""}
${servers
	.map(
		(m) => `<div class="machine">
<div class="machine-header"><span class="dot ${m.online ? "online" : m.services.length === 0 ? "unknown" : "offline"}" title="${m.online ? "online" : "offline"}"></span>${esc(m.name)}<span class="machine-type">${esc(m.type)}</span></div>
${m.services.length === 0 ? `<div class="no-services">no services</div>` : m.services.map((s) => serviceRow(s, snapshot.today)).join("\n")}
</div>`,
	)
	.join("\n")}
${clients.length > 0 ? `<div class="clients">
<div class="clients-header">devices</div>
<div class="clients-list">
${clients.map((m) => `<span class="client"><span class="dot ${m.online ? "online" : "unknown"}" title="${m.online ? "online" : "offline"}"></span>${esc(m.name)}</span>`).join("\n")}
</div>
</div>` : ""}
</main>
<footer>
<div class="footer-meta"><span id="checked"${age !== null && age > STALE_SECONDS ? ' class="stale"' : ""}>${checked}</span><a href="https://github.com/taciturnaxolotl/status/commit/${COMMIT_SHA}">${COMMIT_SHA}</a></div>
</footer>
<script>
async function refresh() {
	if (document.hidden) return;
	try {
		const res = await fetch("/");
		if (!res.ok) throw new Error(res.status);
		const next = new DOMParser().parseFromString(await res.text(), "text/html");
		for (const part of ["main", "footer", "link[rel=icon]"]) document.querySelector(part).replaceWith(next.querySelector(part));
	} catch {
		const checked = document.getElementById("checked");
		checked.textContent = "can't refresh";
		checked.className = "stale";
	}
}
setInterval(refresh, 60_000);
document.addEventListener("visibilitychange", refresh);
</script>
</body>
</html>`;
}

export function handleIndex(fleet: Fleet, snapshot: Snapshot, now: number): Response {
	return new Response(renderIndex(fleet, snapshot, now), {
		headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=30" },
	});
}
