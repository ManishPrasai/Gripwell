/**
 * GET /api/fitting/slots?store=<store id>
 * → { days: [{ date: 'YYYY-MM-DD', label: 'Today', slots: [{ time: '09:30', free: 2 }] }] }
 *
 * Free fitting starts at one branch for the next 7 days: the same maths as the
 * home board (lib/fitting-board.ts), so a time shown on the board is offered here.
 * Never cached: a bay can go at any moment.
 */
import { NextRequest, NextResponse } from 'next/server'
import { loadStoreDays } from '@/lib/fitting-board'

export async function GET(req: NextRequest) {
  const storeId = req.nextUrl.searchParams.get('store') ?? ''
  if (!storeId) return NextResponse.json({ error: 'Choose a branch first.' }, { status: 400 })
  try {
    const r = await loadStoreDays(storeId)
    if (!r) return NextResponse.json({ error: 'That branch isn’t taking bookings.' }, { status: 404 })
    return NextResponse.json({ days: r.days }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('[fitting/slots]', e)
    return NextResponse.json({ error: 'Could not load fitting times.' }, { status: 500 })
  }
}
