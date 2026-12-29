import { handleRollupsGet, handleRollupsPost } from '@/lib/rollups'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return handleRollupsGet(request)
}

export async function POST(request: Request) {
  return handleRollupsPost(request)
}
