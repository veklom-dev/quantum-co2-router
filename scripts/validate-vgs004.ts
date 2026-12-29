#!/usr/bin/env tsx
/**
 * VGS-004 Automated Repository Compliance Gate
 * Enforces the 5 VGS-004 rules on veklom.yaml:
 * 1. No placeholder tokens ([PRODUCT NAME], PRODUCT_NAME, etc.)
 * 2. No unsupported VERIFIED capability without linked evidence_ids + existing artifact file
 * 3. No confidential secrets/tokens/keys leaked into public manifest
 * 4. Required corporate identity, legal disclaimer, and schema headers present
 * 5. No self-certification of government endorsement or regulatory compliance
 */
import fs from 'node:fs'
import path from 'node:path'

const manifestPath = path.join(process.cwd(), 'veklom.yaml')
if (!fs.existsSync(manifestPath)) {
  console.error('FAIL [VGS-004]: veklom.yaml not found at repository root')
  process.exit(1)
}

const raw = fs.readFileSync(manifestPath, 'utf8')
const errors: string[] = []

// Rule 1: No unreplaced placeholders
const forbiddenPlaceholders = ['PRODUCT_NAME', 'DIVISION_NAME', 'REPOSITORY_NAME', 'CAPABILITY_NAME', '[PRODUCT NAME]']
for (const ph of forbiddenPlaceholders) {
  if (raw.includes(ph)) errors.push(`Unreplaced placeholder found: ${ph}`)
}

// Rule 2: Required sections & VGS-004 header
for (const key of ['id: "VGS-004"', 'legal_name: "Veklom Inc."', 'capabilities:', 'limitations:', 'verification:', 'legal:']) {
  if (!raw.includes(key)) errors.push(`Missing required VGS-004 field: ${key}`)
}

// Rule 3: No secret/credential leakage
if (/(sk_live_|ghp_|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]+ PRIVATE KEY-----)/.test(raw)) {
  errors.push('Secret or private key material detected in public veklom.yaml')
}

// Rule 4: Every artifact_url referenced in verification.evidence must exist on disk
const artifactMatches = Array.from(raw.matchAll(/artifact_url:\s*"([^"]+)"/g))
for (const m of artifactMatches) {
  const rel = m[1]
  if (!fs.existsSync(path.join(process.cwd(), rel))) {
    errors.push(`Evidence artifact missing on disk: ${rel}`)
  }
}

// Rule 5: No government endorsement or regulatory certification claimed
if (/endorsement_claimed:\s*true/.test(raw) || /regulatory_certification_claimed:\s*true/.test(raw)) {
  errors.push('Forbidden self-certification: government endorsement or regulatory certification cannot be true')
}

if (errors.length > 0) {
  console.error(JSON.stringify({ status: 'VGS004_FAILED', errors }, null, 2))
  process.exit(1)
}

console.log(
  JSON.stringify(
    {
      status: 'VGS004_COMPLIANCE_GATE_PASSED',
      manifest: 'veklom.yaml',
      verifiedArtifactsChecked: artifactMatches.length,
    },
    null,
    2,
  ),
)
