import { prisma } from '@nova/database'
import { STORES } from './stores'
import { fittingRate, isVehicleType, type VehicleType } from './fitting'
import {
  DAY_NAMES, LEAD_MIN, addDays, dayLabel, freeSlots, londonNow, nextFree, weekdayOf,
  type DayHours, type FreeSlot, type LondonNow,
} from './fitting-slots'

/* ── The departure board's data: the next free fitting bay at each branch ── */

export interface BoardRow {
  storeId:     string        // lib/stores id, e.g. 'camden'
  short:       string        // 'Camden'
  area:        string        // 'Camden NW1 9NX'
  date:        string | null // YYYY-MM-DD of the next free start
  day:         string | null // 'Today' | 'Tomorrow' | 'Sat 22 Nov'
  time:        string | null // 'HH:MM'
  free:        number        // bays free at that start
  leftToday:   number        // free starts still bookable today (0 = full today)
  fittingRate: number        // £ per wheel position, passenger car, VAT incl.
}

export interface Board { now: LondonNow; rows: BoardRow[] }

export const LOOKAHEAD_DAYS = 7
const iso = (d: Date) => d.toISOString().slice(0, 10)

/* ── What's already booked, shared by the board, the checkout picker and the
   order recorder so all three agree on which bays are free. `db` may be a
   transaction client, so the recorder reads under its lock. ── */
type Db = Pick<typeof prisma, 'appointment' | 'guestAppointment' | 'appointmentSlot'>

export interface Booked {
  bookingsOn: (storeId: string, date: string) => string[]
  blockedOn:  (storeId: string, date: string) => Set<string>
}

export async function loadBooked(db: Db, storeIds: string[], fromDate: string, untilDate: string): Promise<Booked> {
  const inRange = { gte: new Date(`${fromDate}T00:00:00Z`), lt: new Date(`${untilDate}T00:00:00Z`) }
  const [appointments, guests, blocked] = await Promise.all([
    db.appointment.findMany({
      where:  { storeId: { in: storeIds }, date: inRange, status: { notIn: ['CANCELLED'] } },
      select: { storeId: true, date: true, timeSlot: true },
    }),
    db.guestAppointment.findMany({
      where:  { storeId: { in: storeIds }, status: { not: 'cancelled' }, appointmentSlot: { date: inRange } },
      select: { storeId: true, appointmentSlot: { select: { date: true, time: true } } },
    }),
    db.appointmentSlot.findMany({
      where:  { storeId: { in: storeIds }, date: inRange, isAvailable: false },
      select: { storeId: true, date: true, time: true },
    }),
  ])

  const bookings = new Map<string, string[]>()   // `${storeId}|${date}` → start times
  const push = (k: string, time: string) => bookings.set(k, [...(bookings.get(k) ?? []), time])
  for (const a of appointments) push(`${a.storeId}|${iso(a.date)}`, a.timeSlot)
  for (const g of guests) push(`${g.storeId}|${iso(g.appointmentSlot.date)}`, g.appointmentSlot.time)

  const off = new Map<string, Set<string>>()     // `${storeId}|${date}` → times the branch switched off
  for (const b of blocked) {
    const k = `${b.storeId}|${iso(b.date)}`
    off.set(k, (off.get(k) ?? new Set()).add(b.time))
  }

  return {
    bookingsOn: (storeId, date) => bookings.get(`${storeId}|${date}`) ?? [],
    blockedOn:  (storeId, date) => off.get(`${storeId}|${date}`) ?? new Set(),
  }
}

export function hoursByWeekday(rows: { dayOfWeek: string; openTime: string; closeTime: string; isClosed: boolean }[]) {
  const hours = new Map<number, DayHours>()
  for (const h of rows) {
    const wd = DAY_NAMES.indexOf(h.dayOfWeek as typeof DAY_NAMES[number])
    if (wd >= 0) hours.set(wd, { open: h.openTime, close: h.closeTime, closed: h.isClosed })
  }
  return hours
}

const HOURS_SELECT = { select: { dayOfWeek: true, openTime: true, closeTime: true, isClosed: true } } as const

/* ── The checkout picker: every free start at one branch, day by day. ── */
export interface PickerDay { date: string; label: string; slots: FreeSlot[] }

export async function loadStoreDays(storeId: string, at: Date = new Date()): Promise<{ now: LondonNow; days: PickerDay[] } | null> {
  const now = londonNow(at)
  const store = await prisma.store.findFirst({
    where:  { id: storeId, isActive: true, deletedAt: null },
    select: { id: true, hours: HOURS_SELECT },
  })
  if (!store) return null
  const hours  = hoursByWeekday(store.hours)
  const booked = await loadBooked(prisma, [store.id], now.date, addDays(now.date, LOOKAHEAD_DAYS))
  const days: PickerDay[] = []
  for (let i = 0; i < LOOKAHEAD_DAYS; i++) {
    const date = addDays(now.date, i)
    const slots = freeSlots({
      hours:     hours.get(weekdayOf(date)),
      bookings:  booked.bookingsOn(store.id, date),
      blocked:   booked.blockedOn(store.id, date),
      notBefore: i === 0 ? now.minutes + LEAD_MIN : 0,
    })
    if (slots.length) days.push({ date, label: dayLabel(date, now.date), slots })
  }
  return { now, days }
}

export async function loadBoard(vehicle: VehicleType = 'passenger', at: Date = new Date()): Promise<Board> {
  const now   = londonNow(at)

  const stores = await prisma.store.findMany({
    where:  { slug: { in: STORES.map(s => s.id) }, isActive: true, deletedAt: null },
    select: {
      id: true, slug: true,
      hours:         HOURS_SELECT,
      fittingPrices: { select: { vehicleType: true, price: true } },
    },
  })
  const booked = await loadBooked(prisma, stores.map(s => s.id), now.date, addDays(now.date, LOOKAHEAD_DAYS))

  const rows: BoardRow[] = STORES.flatMap(s => {
    const db = stores.find(d => d.slug === s.id)
    if (!db) return []
    const hours = hoursByWeekday(db.hours)
    const prices: Partial<Record<VehicleType, number>> = {}
    for (const p of db.fittingPrices) if (isVehicleType(p.vehicleType)) prices[p.vehicleType] = Number(p.price)

    const next = nextFree({
      now,
      days:       LOOKAHEAD_DAYS,
      hoursFor:   wd => hours.get(wd),
      bookingsOn: date => booked.bookingsOn(db.id, date),
      blockedOn:  date => booked.blockedOn(db.id, date),
    })
    const leftToday = freeSlots({
      hours:     hours.get(weekdayOf(now.date)),
      bookings:  booked.bookingsOn(db.id, now.date),
      blocked:   booked.blockedOn(db.id, now.date),
      notBefore: now.minutes + LEAD_MIN,
    }).length
    return [{
      storeId: s.id, short: s.short, area: s.suburb, leftToday,
      date: next?.date ?? null,
      day:  next ? dayLabel(next.date, now.date) : null,
      time: next?.time ?? null,
      free: next?.free ?? 0,
      fittingRate: fittingRate(vehicle, prices),
    }]
  })

  // Soonest first; branches with nothing this week go last.
  rows.sort((a, b) =>
    (a.date && a.time ? `${a.date} ${a.time}` : '~').localeCompare(b.date && b.time ? `${b.date} ${b.time}` : '~')
    || a.short.localeCompare(b.short))

  return { now, rows }
}
