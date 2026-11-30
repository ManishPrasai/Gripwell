import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { prisma } from '@nova/database'
import { sendOrderConfirmation } from '../../../../lib/email'
import { resolveCartCustomerId, resolveOrderCustomerId, attachGuestCookie } from '../../../lib/guest-cart'
import { vatIncluded, fittingPositions } from '../../../../lib/fitting'
import { recordPaidOrder, type Recorded } from '../../../../lib/record-order'

// STRIPE_SECRET_KEY is required here — this route decides whether an order
// gets marked PAID, so unlike other best-effort Stripe lookups elsewhere, a
// missing key must hard-fail rather than silently skip verification.
let _stripe: Stripe | null = null
function getStripe(): Stripe {
  if (_stripe) return _stripe
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY environment variable is not set')
  _stripe = new Stripe(key, { apiVersion: '2026-06-24.dahlia', httpClient: Stripe.createFetchHttpClient() })
  return _stripe
}

// ── POST /api/checkout/success ────────────────────────────────────────────────
// Called immediately after a successful Stripe payment confirmation.
//
// Flow:
//  1. Verify the PaymentIntent actually succeeded — the sole source of truth
//     for whether an order gets created and marked PAID.
//  2. Idempotency guard — if paymentIntentId already has an Order, return it.
//  3. Verify the charged amount matches the current cart's computed total.
//  4. lib/record-order.ts records it in one transaction: order + items, stock
//     taken off, fitting appointment booked, discount usage, cart cleared.
//  5. Return { orderId, orderNumber, total, fitting } to the frontend.
export async function POST(req: NextRequest) {
  try {
    const body             = await req.json().catch(() => ({}))
    const b                = body as { paymentIntentId?: string; email?: string; name?: string; phone?: string; storeName?: string; notes?: string }
    const paymentIntentId  = b.paymentIntentId ?? null
    const contactEmail     = (b.email ?? '').trim()
    const contactName      = (b.name ?? '').trim() || 'Customer'
    const storeName        = (b.storeName ?? '').trim()
    const rawPhone         = (b.phone ?? '').trim()
    const contactPhone     = /^\+?[\d\s()-]{7,20}$/.test(rawPhone) ? rawPhone.replace(/\s+/g, ' ') : ''
    const bodyNotes        = typeof b.notes === 'string' ? b.notes.trim().slice(0, 300) : ''

    const { customerId: userId, guestId, isNew } = await resolveCartCustomerId(req)

    // ── 1. A real, successful PaymentIntent is required — no payment, no order.
    if (!paymentIntentId) {
      return NextResponse.json({ error: 'Missing paymentIntentId.' }, { status: 400 })
    }

    // ── 2. Verify the PaymentIntent with Stripe — hard fail on any mismatch.
    //  This is the only check that proves money actually changed hands; every
    //  other field below is derived from data this route already trusted, so a
    //  forged/absent/unpaid/wrong-cart paymentIntentId must be rejected here.
    let intent: Stripe.PaymentIntent
    try {
      intent = await getStripe().paymentIntents.retrieve(paymentIntentId)
    } catch {
      return NextResponse.json({ error: 'Payment could not be verified.' }, { status: 402 })
    }
    if (intent.status !== 'succeeded') {
      return NextResponse.json({ error: 'Payment has not completed.' }, { status: 402 })
    }
    if (intent.metadata?.customerId !== userId) {
      return NextResponse.json({ error: 'Payment does not belong to this cart.' }, { status: 403 })
    }

    // ── Idempotency: already recorded (a retry, or the webhook got there first).
    if (await prisma.order.findFirst({ where: { stripePaymentIntentId: paymentIntentId }, select: { id: true } })) {
      const r = await recordPaidOrder(intent)   // returns the existing order, writes nothing
      if (r) return NextResponse.json(answer(r))
    }

    // ── 4. Fetch active cart rows ─────────────────────────────────────────────
    const cartItems = await prisma.cartItem.findMany({
      where: { customerId: userId },
    })

    if (cartItems.length === 0) {
      // Cart already cleared — order was likely already recorded
      return NextResponse.json(
        { error: 'Cart is empty — the order may have already been recorded.' },
        { status: 400 },
      )
    }

    // ── 5. Resolve slug → { id, price } from product tables ──────────────────
    // CartItem.productId stores the slug; OrderItem.tyreId/wheelId need the UUID.
    const tyreSlugs  = cartItems.filter(i => i.productType === 'tyre').map(i => i.productId)
    const wheelSlugs = cartItems.filter(i => i.productType === 'wheel').map(i => i.productId)

    type ProductRow = {
      id: string; slug: string; price: { toString: () => string }; brand: string; model: string
      tyreSize?: { width: number; profile: number; rimDiameter: number; loadIndex: number | null; speedRating: string | null } | null
      diameter?: number; width?: unknown; pcd?: string
    }

    const [tyreRows, wheelRows]: [ProductRow[], ProductRow[]] = await Promise.all([
      tyreSlugs.length
        ? prisma.tyre.findMany({ where: { slug: { in: tyreSlugs } }, select: { id: true, slug: true, price: true, brand: true, model: true, tyreSize: { select: { width: true, profile: true, rimDiameter: true, loadIndex: true, speedRating: true } } } }) as Promise<ProductRow[]>
        : Promise.resolve([] as ProductRow[]),
      wheelSlugs.length
        ? prisma.wheel.findMany({ where: { slug: { in: wheelSlugs } }, select: { id: true, slug: true, price: true, brand: true, model: true, diameter: true, width: true, pcd: true } }) as Promise<ProductRow[]>
        : Promise.resolve([] as ProductRow[]),
    ])

    const tyreMap  = new Map<string, ProductRow>(tyreRows.map(t  => [t.slug, t]))
    const wheelMap = new Map<string, ProductRow>(wheelRows.map(w => [w.slug, w]))

    // ── 6. Build financials ───────────────────────────────────────────────────
    const subtotal = cartItems.reduce((sum, item) => {
      const row = item.productType === 'tyre'
        ? tyreMap.get(item.productId)
        : wheelMap.get(item.productId)
      return sum + Number(row?.price ?? 0) * item.quantity
    }, 0)

    // Recover discount + VAT + fitting from the already-verified PaymentIntent's
    // metadata (set by create-payment-intent when the charge was created).
    const m = intent.metadata
    // Notes travel on the PaymentIntent (set by /api/checkout/notes); the body copy is a fallback.
    const notes = (m.notes || bodyNotes).slice(0, 300)
    const discountAmount = Number(m.discountCents || 0) / 100
    const fitting  = m.fittingCents != null ? Number(m.fittingCents) / 100 : 0
    const fulfilMethod: 'fit' | 'pickup' = m.fulfilMethod === 'pickup' ? 'pickup' : 'fit'
    const fitCount = m.fitCount != null ? Number(m.fitCount) : 0

    // Prices are VAT-inclusive (lib/fitting.ts): VAT is the share inside the
    // total, recorded for the invoice, never added on top.
    const total = Math.max(0, subtotal + fitting - discountAmount)
    const VAT   = m.VATCents != null ? Number(m.VATCents) / 100 : Math.round(vatIncluded(total) * 100) / 100

    // ── 6b. The charged amount must match what this cart computes right now —
    //  otherwise the cart was mutated after payment (e.g. pay for one cheap
    //  item, then swap in an expensive cart before calling this route). A
    //  1-cent tolerance absorbs float rounding noise, not real tampering.
    if (Math.abs(Math.round(total * 100) - intent.amount) > 1) {
      return NextResponse.json({ error: 'Cart no longer matches the amount paid.' }, { status: 409 })
    }

    // ── 6c. Attribute the order to a real, identifiable customer when an email
    //  was given at checkout (find-or-create by email — matches an existing
    //  registered account if there is one); otherwise it stays on the
    //  anonymous guest-cart placeholder.
    const orderCustomerId = await resolveOrderCustomerId(contactEmail, contactName, userId, contactPhone)

    // ── 7. Order, stock, fitting slot, discount, cart: one transaction (lib/record-order.ts).
    const rec = await recordPaidOrder(intent, { customerId: orderCustomerId, notes })
    if (!rec) return NextResponse.json({ error: 'Cart is empty — the order may have already been recorded.' }, { status: 400 })
    if (!rec.created) return NextResponse.json(answer(rec))   // the webhook recorded it a moment ago
    const { orderNumber } = rec

    console.log(`[checkout/success] Order ${orderNumber} created — £${total.toFixed(2)}`)

    // ── 8. Order confirmation + invoice email (best-effort; never blocks) ─────
    if (contactEmail) {
      const emailItems = cartItems.map(item => {
        const isTyre = item.productType === 'tyre'
        const row    = isTyre ? tyreMap.get(item.productId) : wheelMap.get(item.productId)
        const unit   = Number(row?.price ?? 0)
        let sub = ''
        if (isTyre && row?.tyreSize) {
          const ts = row.tyreSize
          sub = `${ts.width}/${ts.profile}R${ts.rimDiameter}${ts.loadIndex && ts.speedRating ? ` · ${ts.loadIndex}${ts.speedRating}` : ''}`
        } else if (!isTyre && row) {
          sub = `${row.diameter}"×${Number(row.width)} · ${row.pcd}`
        }
        return {
          name: `${row?.brand ?? ''} ${row?.model ?? ''}`.trim() || (isTyre ? 'Tyre' : 'Wheel'),
          sub, qty: item.quantity, unitPrice: unit, total: unit * item.quantity,
        }
      })
      const itemCount = fittingPositions(cartItems)   // wheel positions, as fitting is charged
      try {
        await sendOrderConfirmation({
          to: contactEmail, customerName: contactName, orderNumber, items: emailItems,
          subtotal, VAT, fitting, discount: discountAmount, total,
          fulfilMethod, fitCount: fitCount || itemCount, itemCount,
          storeName: rec.fitting?.storeName || storeName || undefined,
          fittingSlot: rec.fitting ? `${fittingDay(rec.fitting.date)} at ${rec.fitting.time}` : undefined,
        })
      } catch (e) { console.error('[checkout/success] confirmation email failed', e) }
    }

    return attachGuestCookie(NextResponse.json(answer(rec)), guestId, isNew)

  } catch (err) {
    console.error('[checkout/success]', err)
    return NextResponse.json({ error: 'Failed to record order.' }, { status: 500 })
  }
}

// What the checkout page needs to show the confirmation, including the fitting slot.
function answer(r: Recorded) {
  return {
    orderId: r.orderId, orderNumber: r.orderNumber, total: r.total,
    fitting: r.fitting, fittingLost: r.fittingLost,
  }
}

const fittingDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
