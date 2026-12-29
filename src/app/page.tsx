export const dynamic = 'force-dynamic'

export default function BrokerStatusPage() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-xl border border-slate-800 bg-slate-900/80 p-8 space-y-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-mono uppercase tracking-widest text-emerald-400">
            ecobe-mvp · MCP Broker
          </span>
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-mono text-emerald-300">
            BROKER ONLY
          </span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">
          CO2 Router Control-Plane Broker
        </h1>
        <p className="text-sm text-slate-400 leading-relaxed">
          This service is the MCP &amp; API broker between{' '}
          <a href="https://co2router.com" className="text-emerald-400 underline">
            co2router.com
          </a>{' '}
          and the protected <code className="text-slate-200">ecobe-engine</code> core.
          Public marketing pages and the HaloGrid operator console live on{' '}
          <a href="https://co2router.com/live" className="text-emerald-400 underline">
            co2router.com/live
          </a>
          .
        </p>
        <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-4 font-mono text-xs text-slate-300 space-y-1.5">
          <div>GET /api/v1/health — broker &amp; engine health</div>
          <div>GET /api/v1/dashboard/forecast-accuracy — forecast accuracy metrics</div>
          <div>POST /api/v1/ci/route — deterministic pre-execution routing</div>
          <div>POST /mcp — Model Context Protocol endpoint</div>
        </div>
      </div>
    </main>
  )
}
