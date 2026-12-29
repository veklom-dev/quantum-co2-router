import {
  EDGE_API_BASE,
  VeklomActivityCue,
  getLocale,
  mountVeklomKit,
} from "./kit/veklom-ecosystem-kit.js";

const COPY = {
  "en-CA": {
    eyebrow: "VEKLOM INC. · CBCA #1846466-9 · CARBON-AWARE ROUTING (CA-QC HYDRO)",
    title: 'Route compute to clean hydro grids — <span class="vk-accent">with cryptographic carbon receipts.</span>',
    lead: "ECOBE Quantum CO2 Router evaluates marginal grid intensity (gCO2eq/kWh), water provenance, and sovereign residency constraints before dispatching AI training, inference, or CI workloads — enforcing carbon ceilings fail-closed.",
    ctaDemo: "Run Carbon Router Demo ↓",
    ctaDl: "Download & Quickstart",
    ctaJoin: "Sign Up & Join (Card / x402)",
    demoKicker: "INTERACTIVE CARBON ROUTER SIMULATOR",
    demoSub: "Compare regional grid intensity & seal decision on Cloudflare Edge",
    lblWorkload: "Workload Profile",
    lblCeiling: "Carbon Ceiling (gCO2/kWh)",
    lblOrigin: "Baseline Region",
    lblTarget: "Sovereign Target Grid",
    btnRoute: "Route & Verify on Edge",
    btnBreach: "Simulate Ceiling Breach (423)",
    outLabel: "Live Routing Decision & Edge Receipt",
  },
  "fr-CA": {
    eyebrow: "VEKLOM INC. · LCSA #1846466-9 · ROUTAGE SENSIBLE AU CARBONE (HYDRO QC)",
    title: 'Acheminez vos calculs vers l’hydroélectricité propre — <span class="vk-accent">avec reçus carbone cryptographiques.</span>',
    lead: "Le routeur ECOBE Quantum CO2 évalue l’intensité marginale (gCO2eq/kWh), l’empreinte hydrique et la souveraineté des données avant de répartir vos charges d’IA ou d’intégration continue — avec blocage automatique en cas de dépassement.",
    ctaDemo: "Tester le routeur carbone ↓",
    ctaDl: "Télécharger et démarrer",
    ctaJoin: "S’inscrire et adhérer (Carte / x402)",
    demoKicker: "SIMULATEUR INTERACTIF DE ROUTAGE CARBONE",
    demoSub: "Comparez l’intensité des réseaux et scellez la décision sur Cloudflare Edge",
    lblWorkload: "Profil de charge de calcul",
    lblCeiling: "Plafond carbone (gCO2/kWh)",
    lblOrigin: "Région de référence",
    lblTarget: "Réseau cible souverain",
    btnRoute: "Acheminer et vérifier sur Edge",
    btnBreach: "Simuler un dépassement (HTTP 423)",
    outLabel: "Décision de routage et reçu Edge en direct",
  },
};

mountVeklomKit({
  header: "#vk-header",
  telemetry: "#vk-telemetry",
  downloads: "#vk-downloads",
  metering: "#vk-metering",
  monetization: "#vk-monetization",
  footer: "#vk-footer",
  activeProduct: "co2",
  productLabel: "CO2 Router",
  repo: "quantum-co2-router",
  packageName: "quantum-co2-router · co2.veklom.com",
  cliCommand: "git clone https://github.com/veklom-dev/quantum-co2-router.git",
  quickstartCmd: "npm install && npm run build:mcp && npm test",
});

function syncCopy() {
  const c = COPY[getLocale()];
  const setText = (id, v) => { const n = document.getElementById(id); if (n) n.textContent = v; };
  const setHtml = (id, v) => { const n = document.getElementById(id); if (n) n.innerHTML = v; };
  setText("p-eyebrow", c.eyebrow);
  setHtml("p-title", c.title);
  setText("p-lead", c.lead);
  setText("p-cta-demo", c.ctaDemo);
  setText("p-cta-dl", c.ctaDl);
  setText("p-cta-join", c.ctaJoin);
  setText("p-demo-kicker", c.demoKicker);
  setText("p-demo-sub", c.demoSub);
  setText("lbl-workload", c.lblWorkload);
  setText("lbl-ceiling", c.lblCeiling);
  setText("lbl-origin", c.lblOrigin);
  setText("lbl-target", c.lblTarget);
  setText("btn-route", c.btnRoute);
  setText("btn-breach", c.btnBreach);
  setText("p-out-label", c.outLabel);
}

const cue = new VeklomActivityCue({
  kind: "execution",
  condition: "present",
  liveness: "healthy",
  showToken: true,
  container: document.getElementById("p-demo-cue"),
});

const outEl = document.getElementById("p-demo-out");

async function evaluateRoute(forceBreach = false) {
  const kwh = Number(document.getElementById("co2-workload")?.value || 40);
  const ceiling = Number(document.getElementById("co2-ceiling")?.value || 60);
  const originG = Number(document.getElementById("co2-origin")?.value || 340);
  const targetEl = document.getElementById("co2-target");
  const targetG = forceBreach ? 340 : Number(targetEl?.value || 2);
  const targetLabel = forceBreach
    ? "us-east-1 (340 gCO2/kWh)"
    : targetEl?.options?.[targetEl.selectedIndex]?.text || "ca-qc-1";

  const baselineGrams = Number((kwh * originG).toFixed(1));
  const routedGrams = Number((kwh * targetG).toFixed(1));
  const savedGrams = Number((baselineGrams - routedGrams).toFixed(1));
  const savedPct = baselineGrams > 0 ? Number(((savedGrams / baselineGrams) * 100).toFixed(1)) : 0;
  const blocked = targetG > ceiling;

  cue.setState({ condition: "active", liveness: "healthy" });
  outEl.textContent = "Computing carbon routing proof on Cloudflare Edge...";

  const decisionPayload = {
    protocol: "ECOBE_CO2_ROUTER_V1",
    kwh,
    ceilingGPerKwh: ceiling,
    originGPerKwh: originG,
    targetGrid: targetLabel,
    targetGPerKwh: targetG,
    baselineGrams,
    routedGrams,
    savedGrams,
    savedPct,
    verdict: blocked ? "HTTP_423_CEILING_BLOCKED" : "ROUTED_VERIFIED",
  };

  try {
    const res = await fetch(`${EDGE_API_BASE}/api/v1/fabric/offload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ id: "co2-route-1", payloadText: JSON.stringify(decisionPayload), windowSize: 64 }],
      }),
    });
    const edgeData = await res.json();
    cue.setState({ condition: blocked ? "failed" : res.ok ? "verified" : "degraded", liveness: "healthy" });
    outEl.textContent = JSON.stringify({
      httpStatus: blocked ? 423 : res.status,
      decision: decisionPayload,
      edgeReceipt: edgeData?.items?.[0] ?? edgeData,
    }, null, 2);
  } catch (err) {
    cue.setState({ condition: "degraded", liveness: "waiting" });
    outEl.textContent = JSON.stringify({ decision: decisionPayload, edgeError: String(err) }, null, 2);
  }
}

document.getElementById("btn-route")?.addEventListener("click", () => evaluateRoute(false));
document.getElementById("btn-breach")?.addEventListener("click", () => evaluateRoute(true));

syncCopy();
window.addEventListener("veklom:langchange", syncCopy);
