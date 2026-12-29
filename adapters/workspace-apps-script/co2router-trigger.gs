/**
 * Sovereign Google Apps Script V8 Trigger for CO2 Router Quantum & Counterfactual MCP Gateway.
 * Requires Google Workspace Data Regions + "runtimeVersion": "V8" in appsscript.json.
 * Run under an installable trigger (not simple onOpen/onEdit) for pre-flight authorization.
 */
function authorizeHybridQuantumWorkload(probeResult, dagNodes) {
  const props = PropertiesService.getScriptProperties();
  const brokerUrl = props.getProperty('CO2ROUTER_BROKER_URL') || 'https://ecobe-mvp.vercel.app';
  const apiKey = props.getProperty('CO2ROUTER_API_KEY');
  const dataRegion = props.getProperty('WORKSPACE_DATA_REGION') || 'US';

  if (!apiKey) {
    throw new Error('CO2ROUTER_API_KEY script property is required (fail-closed).');
  }

  const requestId = 'req_cf_' + Utilities.getUuid().slice(0, 12);
  const payload = {
    requestId: requestId,
    idempotencyKey: 'idem_' + requestId + '_' + probeResult.target_qpu_id,
    timeoutMs: 95,
    caller: {
      source: 'workspace-apps-script-v8',
      dataRegion: dataRegion,
      scriptId: ScriptApp.getScriptId()
    },
    probe: probeResult,
    dagNodes: dagNodes || [],
    criticality: 'standard',
    allowDelay: true,
    maxDelayMinutes: 15,
    signalPolicy: 'lowest_defensible'
  };

  const response = UrlFetchApp.fetch(brokerUrl + '/api/v1/adapters/quantum/authorize', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'x-ecobe-adapter': 'ecobe.quantum-counterfactual.adapter.v1'
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const body = JSON.parse(response.getContentText());

  if (code !== 200 || body.decision === 'deny') {
    throw new Error('CO2 Router fail-closed deny (' + code + '): ' + (body.reasonCode || body.error));
  }

  return body;
}
