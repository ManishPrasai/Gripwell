/**
 * Records a paid PaymentIntent as an Order. The one path for both callers:
 * /api/checkout/success (browser came back) and the Stripe webhook (it didn't).
 *
 * One transaction does all of it, so a half-recorded order can't exist:
 *   order + items → stock taken off → fitting appointment booked → discount
 *   usage → cart cleared.
 *
 * Two advisory locks make it safe under concurrency:
 *   - per PaymentIntent: the success route and the webhook often arrive
 *     together; the second waits, then finds the order and returns it.
 *   - per branch + day: two customers paying for the last bay at once are
 *     served one after the other; the second gets the next free start that
 *     day (or a note for staff to call them), never a double-booked bay.
 */
import type Stripe from 'stripe'
import { prisma } from '@nova/database'
import { STORES } from './stores'
import { BAYS, addDays, claimTime, weekdayOf } from './fitting-slots'
import { hoursByWeekday, loadBooked } from './fitting-board'

export const FITTING_SERVICE = 'Tyre fitting & balancing'

export interface RecordedFitting { storeName: string; date: string; time: string; moved: boolean }
export interface Recorded {
  orderId:     string
  orderNumber: string
  total:       number
  created:     boolean               // false: an earlier call already recorded it
  fitting:     RecordedFitting | null
  fittingLost: boolean               // they asked for a slot but the day was full by the time they paid
}

export const orderNumberOf = (id: string) => `GW-${id.slice(0, 8).toUpperCase()}`
const isoDate = /^\d{4}-\d{2}-\d{2}$/
const hhmm = /^\d{2}:\d{2}$/

/** null: nothing to record (cart already cleared without an order; needs manual review). */
export async function recordPaidOrder(
  intent: Stripe.PaymentIntent,
  opts: { customerId?: string; notes?: string } = {},
): Promise<Recorded | null> {
  const piId  = intent.id
  const m     = intent.metadata ?? {}
  const owner = m.customerId                    // whose cart paid (stamped at PaymentIntent creation)
  const notes = String(m.notes || opts.notes || '').slice(0, 300)   // set on the PI before paying; body copy as fallback
  if (!owner) return null

  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'order:' + piId}))`

    const existing = await tx.order.findFirst({
      where:  { stripePaymentIntentId: piId },
      select: { id: true, total: true, store: { select: { name: true } },
                appointments: { where: { status: { not: 'CANCELLED' } }, select: { date: true, timeSlot: true }, take: 1 } },
    })
    if (existing) {
      const a = existing.appointments[0]
      return {
        orderId: existing.id, orderNumber: orderNumberOf(existing.id), total: Number(existing.total), created: false,
        fitting: a ? { storeName: existing.store.name, date: a.date.toISOString().slice(0, 10), time: a.timeSlot, moved: false } : null,
        fittingLost: false,
      }
    }

    const cart = await tx.cartItem.findMany({ where: { customerId: owner } })
    if (cart.length === 0) return null

    // ── Products: authoritative prices and stock ──────────────────────────
    const slugs = (t: string) => cart.filter(i => i.productType === t).map(i => i.productId)
    const pick  = { id: true, slug: true, price: true, brand: true, model: true } as const
    const [tyres, wheels] = await Promise.all([
      tx.tyre.findMany({ where: { slug: { in: slugs('tyre') } }, select: pick }),
      tx.wheel.findMany({ where: { slug: { in: slugs('wheel') } }, select: pick }),
    ])
    const rowOf = (t: string, slug: string) => (t === 'tyre' ? tyres : wheels).find(r => r.slug === slug)

    // ── Branch: the one the shopper chose (DB id). Camden if it has since gone. ──
    const findStore = (where: { id: string } | { slug: string }) => tx.store.findFirst({
      where:  { ...where, isActive: true, deletedAt: null },
      select: { id: true, slug: true, name: true, hours: { select: { dayOfWeek: true, openTime: true, closeTime: true, isClosed: true } } },
    })
    const store = (m.storeId ? await findStore({ id: m.storeId }) : null) ?? await findStore({ slug: STORES[0].id })
    if (!store) throw new Error(`No active store for order (wanted "${m.storeId}")`)
    if (store.id !== m.storeId) console.warn(`[record-order] store "${m.storeId}" not found; recorded at ${store.slug}`)

    const subtotal = cart.reduce((s, i) => s + Number(rowOf(i.productType, i.productId)?.price ?? 0) * i.quantity, 0)
    const discountAmount = Number(m.discountCents || 0) / 100
    const fitting  = Number(m.fittingCents || 0) / 100
    const customerId = opts.customerId ?? owner
    const staffNotes: string[] = []

    const order = await tx.order.create({
      data: {
        customerId,
        storeId:               store.id,
        status:                'CONFIRMED',
        paymentStatus:         'PAID',
        subtotal,
        discountAmount,
        total:                 intent.amount / 100,   // what Stripe actually charged
        paymentMethod:         'stripe',
        stripePaymentIntentId: piId,
        notes:                 notes || null,
        items: {
          create: [
            ...cart.map(i => {
              const row = rowOf(i.productType, i.productId)
              const unit = Number(row?.price ?? 0)
              return {
                itemType: i.productType,
                tyreId:   i.productType === 'tyre'  ? row?.id ?? null : null,
                wheelId:  i.productType === 'wheel' ? row?.id ?? null : null,
                quantity: i.quantity, unitPrice: unit, totalPrice: unit * i.quantity,
              }
            }),
            ...(fitting > 0 ? [{ itemType: 'fitting', quantity: 1, unitPrice: fitting, totalPrice: fitting }] : []),
          ],
        },
      },
      select: { id: true },
    })
    const orderNumber = orderNumberOf(order.id)

    // ── Stock: take the units off. Checked before payment, so a shortfall
    //  only happens when two shoppers race for the last units; the money is
    //  taken, so record it for staff instead of failing the order. ────────
    for (const i of cart) {
      const row = rowOf(i.productType, i.productId)
      if (!row) continue
      const table = i.productType === 'tyre' ? tx.tyre : tx.wheel
      const { stockQuantity } = await (table as typeof tx.tyre).update({
        where: { id: row.id }, data: { stockQuantity: { decrement: i.quantity } }, select: { stockQuantity: true },
      })
      if (stockQuantity < 0) {
        await (table as typeof tx.tyre).update({ where: { id: row.id }, data: { stockQuantity: 0 } })
        staffNotes.push(`Stock short: ${-stockQuantity} × ${row.brand} ${row.model} to order in.`)
      }
    }

    // ── Fitting appointment ────────────────────────────────────────────────
    let booked: RecordedFitting | null = null
    let fittingLost = false
    const date = String(m.fitDate || ''), want = String(m.fitTime || '')
    if (m.fulfilMethod !== 'pickup' && isoDate.test(date) && hhmm.test(want)) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`bay:${store.id}:${date}`}))`
      const taken = await loadBooked(tx, [store.id], date, addDays(date, 1))
      const time = claimTime({
        hours:    hoursByWeekday(store.hours).get(weekdayOf(date)),
        bookings: taken.bookingsOn(store.id, date),
        blocked:  taken.blockedOn(store.id, date),
        want,
      })
      if (time) {
        const day = new Date(`${date}T00:00:00Z`)
        const slot = await tx.appointmentSlot.upsert({
          where:  { storeId_date_time: { storeId: store.id, date: day, time } },
          update: { currentBookings: { increment: 1 } },
          create: { storeId: store.id, date: day, time, maxBookings: BAYS, currentBookings: 1 },
          select: { id: true },
        })
        // ponytail: find-or-create by name (seeded too); two first-ever orders at once could make a duplicate row.
        const service = await tx.service.findFirst({ where: { name: FITTING_SERVICE }, select: { id: true } })
          ?? await tx.service.create({ data: { name: FITTING_SERVICE, priceFrom: 25, durationMinutes: 60 }, select: { id: true } })
        await tx.appointment.create({
          data: {
            customerId, storeId: store.id, orderId: order.id, appointmentSlotId: slot.id, serviceId: service.id,
            date: day, timeSlot: time, status: 'CONFIRMED',
            notes: `${orderNumber} · ${m.fitCount || '?'} to fit${m.vehicleType ? ` · ${m.vehicleType}` : ''}`,
          },
        })
        booked = { storeName: store.name, date, time, moved: time !== want }
        if (time !== want) staffNotes.push(`Fitting moved from ${want} to ${time}: the ${want} bay was taken while the customer paid.`)
      } else {
        fittingLost = true
        staffNotes.push(`No fitting bay left on ${date} (wanted ${want}). Call the customer to book a time.`)
      }
    }

    if (staffNotes.length) {
      await tx.order.update({
        where: { id: order.id },
        data:  { notes: [notes, ...staffNotes.map(n => `[Staff] ${n}`)].filter(Boolean).join('\n') },
      })
    }

    // ── Discount usage, then clear the cart ────────────────────────────────
    if (m.discountId && discountAmount > 0) {
      await tx.discount.update({ where: { id: m.discountId }, data: { currentUses: { increment: 1 } } })
      await tx.discountUsage.create({ data: { discountId: m.discountId, customerId, orderId: order.id } })
    }
    await tx.cartItem.deleteMany({ where: { customerId: owner } })

    return { orderId: order.id, orderNumber, total: intent.amount / 100, created: true, fitting: booked, fittingLost }
  }, { timeout: 15_000 })
}
