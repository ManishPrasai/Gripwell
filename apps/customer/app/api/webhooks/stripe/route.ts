import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { prisma } from '@nova/database'
import { recordPaidOrder } from '../../../../lib/record-order'
import { contactOf, emailOrderConfirmation } from '../../../../lib/order-email'
import { resolveOrderCustomerId } from '../../../lib/guest-cart'

// ── Stripe server client (lazy) ───────────────────────────────────────────────
// Both getStripe() and getWebhookSecret() defer env reads to request time so
// the build phase never evaluates them with undefined values.
let _stripe: Stripe | null = null
function getStripe(): Stripe {
  if (_stripe) return _stripe
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY environment variable is not set')
  _stripe = new Stripe(key, { apiVersion: '2026-06-24.dahlia', httpClient: Stripe.createFetchHttpClient() })
  return _stripe
}

function getWebhookSecret(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET environment variable is not set')
  return secret
}
// ── POST /api/webhooks/stripe ─────────────────────────────────────────────────
//
// Flow:
//  1. Read raw body — required for Stripe signature verification.
//  2. Verify the Stripe-Signature header against STRIPE_WEBHOOK_SECRET.
//  3. Persist a WebhookEvent row immediately (audit trail).
//  4. Dispatch to the appropriate event handler.
//  5. Update WebhookEvent.status to 'processed' or 'failed'.
//  6. Always return 200 to Stripe (non-200 triggers retries).
//
// IMPORTANT: Next.js must NOT buffer or re-parse the body before it reaches
// this handler. App Router reads `req.text()` as the original byte stream,
// which is what stripe.webhooks.constructEvent expects.
export async function POST(req: NextRequest) {
  // ── 1. Raw body ────────────────────────────────────────────────────────────
  const rawBody = await req.text()
  const sig     = req.headers.get('stripe-signature')

  if (!sig) {
    console.error('[webhook/stripe] Missing Stripe-Signature header')
    return NextResponse.json({ error: 'Missing Stripe-Signature header' }, { status: 400 })
  }

  // ── 2. Verify signature ────────────────────────────────────────────────────
  let event: Stripe.Event
  try {
    event = getStripe().webhooks.constructEvent(rawBody, sig, getWebhookSecret())
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error'
    console.error('[webhook/stripe] Signature verification failed:', msg)
    return NextResponse.json(
      { error: `Webhook signature verification failed: ${msg}` },
      { status: 400 },
    )
  }

  // ── 3. Persist audit log ───────────────────────────────────────────────────
  const webhookLog = await prisma.webhookEvent.create({
    data: {
      source:    'stripe',
      eventType: event.type,
      payload:   JSON.stringify(event),
      status:    'received',
    },
    select: { id: true },
  })

  console.log(`[webhook/stripe] Received ${event.type} (evt: ${event.id})`)

  // ── 4. Dispatch ────────────────────────────────────────────────────────────
  try {
    switch (event.type) {
      case 'payment_intent.succeeded':
        await handlePaymentIntentSucceeded(event.data.object as Stripe.PaymentIntent)
        break

      case 'payment_intent.payment_failed': {
        const pi = event.data.object as Stripe.PaymentIntent
        console.warn(`[webhook/stripe] Payment failed for PI ${pi.id}: ${pi.last_payment_error?.message ?? 'unknown error'}`)
        break
      }

      default:
        // Unhandled events are acknowledged without processing — Stripe will
        // not retry events that receive a 2xx response.
        console.log(`[webhook/stripe] Unhandled event type ignored: ${event.type}`)
    }

    // ── 5a. Mark processed ─────────────────────────────────────────────────
    await prisma.webhookEvent.update({
      where: { id: webhookLog.id },
      data:  { status: 'processed', processedAt: new Date() },
    })

    return NextResponse.json({ received: true })

  } catch (err) {
    // ── 5b. Mark failed ────────────────────────────────────────────────────
    console.error('[webhook/stripe] Handler error:', err)

    await prisma.webhookEvent.update({
      where: { id: webhookLog.id },
      data:  { status: 'failed' },
    }).catch(() => {}) // don't let log update shadow the original error

    // Return 200 so Stripe doesn't retry indefinitely for non-transient errors.
    // Change to 500 if you want Stripe to retry on infrastructure failures.
    return NextResponse.json({ error: 'Handler error — logged' }, { status: 200 })
  }
}

// ── payment_intent.succeeded ──────────────────────────────────────────────────
// The browser normally records the order via /api/checkout/success; this is the
// fallback when it never comes back. Same code path (lib/record-order.ts), and
// a lock per PaymentIntent makes the two safe to run at the same moment.
async function handlePaymentIntentSucceeded(paymentIntent: Stripe.PaymentIntent) {
  // Contact details were stamped on the PI before paying; attribute the order
  // to that customer, as the success route does.
  const m = paymentIntent.metadata ?? {}
  const contact = contactOf(paymentIntent)
  const customerId = m.customerId
    ? await resolveOrderCustomerId(contact.email, contact.name, m.customerId, String(m.contactPhone || ''))
    : undefined
  const r = await recordPaidOrder(paymentIntent, { customerId })
  if (!r) {
    console.warn(`[webhook/stripe] PI ${paymentIntent.id} succeeded (£${(paymentIntent.amount / 100).toFixed(2)}) but has no cart or customer to record — requires manual review.`)
    return
  }
  console.log(`[webhook/stripe] Order ${r.orderNumber} ${r.created ? 'created' : 'already recorded'} for PI ${paymentIntent.id}`)
  // Only the route that created the order emails, so the customer gets one.
  if (r.created) await emailOrderConfirmation(paymentIntent, r, contact)
}
