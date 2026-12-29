import { corsHeaders } from '@/lib/http'
import { handleKubernetesAdmissionRequest } from '@/lib/adapters/kubernetes-admission'

export const dynamic = 'force-dynamic'

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(),
  })
}

export async function POST(request: Request) {
  return handleKubernetesAdmissionRequest(request)
}
