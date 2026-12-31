export const CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html { min-height: 100%; }
  body { font-family: -apple-system, system-ui, sans-serif; background: #0d1117; color: #c9d1d9; padding: 2rem; max-width: 640px; margin: 0 auto; min-height: 100vh; display: flex; flex-direction: column; }
  h1 { font-size: 1.1rem; font-weight: 500; margin-bottom: 0.25rem; }
  .overall { font-size: 0.85rem; color: #8b949e; margin-bottom: 2rem; }
  .uptime-pct { color: #8b949e; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
  .dot.up { background: #2ecc71; }
  .dot.degraded { background: #f39c12; }
  .dot.down { background: #e74c3c; }
  .dot.misconfigured { background: #9b59b6; }
  .dot.timeout { background: #e74c3c; }
  .dot.unknown { background: #8b949e; }
  .dot.online { background: #2ecc71; }
  .dot.offline { background: #e74c3c; }
  .machine { margin-bottom: 1.5rem; }
  .machine-header { display: flex; align-items: center; gap: 0.25rem; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em; color: #8b949e; margin-bottom: 0.5rem; }
  .machine-type { font-size: 0.6rem; background: #21262d; padding: 0.1rem 0.4rem; border-radius: 3px; margin-left: 0.4rem; }
  .service { display: flex; align-items: center; justify-content: space-between; padding: 0.5rem 0; border-bottom: 1px solid #21262d; }
  .service:last-child { border-bottom: none; }
  .svc-left { display: flex; align-items: center; gap: 0.25rem; }
  .svc-name { font-size: 0.85rem; }
  .svc-name a { color: #c9d1d9; text-decoration: none; }
  .svc-name a:hover { text-decoration: underline; }
  .svc-right { font-size: 0.75rem; color: #8b949e; display: flex; align-items: center; gap: 0; flex-shrink: 0; }
  .uptime { width: 3.5rem; text-align: right; }
  .latency { width: 3rem; text-align: right; }
  .no-services { font-size: 0.8rem; color: #8b949e; padding: 0.25rem 0; }
  .clients { margin-bottom: 1.5rem; }
  .clients-header { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em; color: #8b949e; margin-bottom: 0.5rem; }
  .clients-list { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .client { display: flex; align-items: center; gap: 0.25rem; font-size: 0.8rem; color: #8b949e; }
  .uptime-bar { display: block; width: 100%; position: fixed; top: 0; left: 0; right: 0; height: 3px; z-index: 10; }
  .up-day { fill: #2ecc71; }
  .degraded-day { fill: #f39c12; }
  .down-day { fill: #e74c3c; }
  .none-day { fill: #21262d; }
  .incidents { margin-bottom: 1.5rem; }
  .incident-banner { padding: 0.5rem 0; border-bottom: 1px solid #21262d; }
  .incident-banner:last-child { border-bottom: none; }
  .incident-header { display: flex; align-items: baseline; gap: 0.5rem; flex-wrap: wrap; font-size: 0.8rem; }
  .incident-time { color: #8b949e; }
  footer { margin-top: auto; padding-top: 1rem; border-top: 1px solid #21262d; font-size: 0.7rem; color: #8b949e; }
  .footer-meta { display: flex; justify-content: space-between; }
  footer a { color: #8b949e; text-decoration: none; }
  footer a:hover { text-decoration: underline; }
  .history { display: block; width: 90px; height: 8px; border-radius: 2px; margin-right: 0.25rem; }
  .incident-header .down { color: #e74c3c; }
  .incident-header .degraded { color: #f39c12; }
  .stale { color: #f39c12; }
  @media (max-width: 420px) { .history { width: 45px; } }
`;
