/**
 * GET /api/vehicle/plate?reg=AB12CDE → { registration, make, model, year }
 *
 * Server-side proxy to Zyfy (https://zyfy.uk/docs/vehicle) so the key never
 * reaches the browser. Returns only what the finder needs. Tyre sizes are not
 * in Zyfy's data; the client maps make/model to our own fitments (lib/plate.ts).
 *
 * The free plan is 100 requests a month, so every plate is cached and each IP
 * is limited.
 */
import { NextRequest, NextResponse } from 'next/server'
import { normalisePlate, type PlateVehicle } from '@/lib/plate'

const API = 'https://zyfy.uk/v1/vehicle/'
const CACHE_MS = 24 * 60 * 60 * 1000
const LIMIT = 6, WINDOW_MS = 10 * 60 * 1000

// ponytail: per-instance memory, so it resets on restart and isn't shared across
// instances. Move to Redis (packages/database/lib/redis) when the demo is hosted.
const cache = new Map<string, { at: number; v: PlateVehicle | null }>()
const hits = new Map<string, number[]>()

const fail = (status: number, error: string) => NextResponse.json({ error }, { status })
const UNAVAILABLE = 'Plate lookup is unavailable right now. Choose your car below instead.'

export async function GET(req: NextRequest) {
  const reg = normalisePlate(req.nextUrl.searchParams.get('reg') ?? '')
  if (!reg) return fail(400, 'That doesn’t look like a UK number plate.')

  const cached = cache.get(reg)
  if (cached && Date.now() - cached.at < CACHE_MS) return reply(cached.v)

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local'
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter(t => now - t < WINDOW_MS)
  if (recent.length >= LIMIT) return fail(429, 'Too many plate lookups. Try again in a few minutes, or choose your car below.')
  hits.set(ip, [...recent, now])

  const key = process.env.ZYFY_API_KEY
  if (!key) { console.error('plate lookup: ZYFY_API_KEY is not set'); return fail(503, UNAVAILABLE) }

  try {
    let res = await zyfy(reg, key)
    let body = res.ok ? await res.json() : null
    // Unseen plates come back pending; Zyfy says to wait Retry-After and ask again.
    if (body?.enrichmentPending) {
      const wait = Math.min(Number(res.headers.get('retry-after')) || 2, 4)
      await new Promise(r => setTimeout(r, wait * 1000))
      res = await zyfy(reg, key)
      body = res.ok ? await res.json() : null
    }
    if (!res.ok) {
      console.error('plate lookup: zyfy', res.status, await res.text().catch(() => ''))
      return res.status === 400 ? fail(400, 'That doesn’t look like a UK number plate.') : fail(503, UNAVAILABLE)
    }
    if (body.enrichmentPending) return fail(503, 'We’re still looking that plate up. Try again in a few seconds.')

    const v: PlateVehicle | null = body.make
      ? { registration: reg, make: body.make, model: body.model ?? null, year: body.yearOfManufacture ?? null }
      : null
    cache.set(reg, { at: Date.now(), v })
    return reply(v)
  } catch (err) {
    console.error('plate lookup error:', err)
    return fail(503, UNAVAILABLE)
  }
}

function zyfy(reg: string, key: string) {
  return fetch(API + reg, { headers: { 'X-Api-Key': key }, signal: AbortSignal.timeout(8000), cache: 'no-store' })
}

function reply(v: PlateVehicle | null) {
  return v ? NextResponse.json(v) : fail(404, 'We couldn’t find that plate. Check it, or choose your car below.')
}
