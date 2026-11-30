/**
 * Order confirmation email, built from the recorded order (not the cart, which
 * is cleared by then). Called by whichever route recorded the order, i.e. the
 * one where recordPaidOrder() returned created: true, so it goes out once.
 */
import type Stripe from 'stripe'
import { prisma } from '@nova/database'
import { sendOrderConfirmation } from './email'
import { vatIncluded, fittingPositions } from './fitting'
import type { Recorded } from './record-order'

export interface Contact { email: string; name: string }

/** Contact details stamped on the PaymentIntent by create-payment-intent. */
export const contactOf = (intent: Stripe.PaymentIntent): Contact => ({
  email: String(intent.metadata?.contactEmail || '').trim(),
  name:  String(intent.metadata?.contactName || '').trim() || 'Customer',
})

const fittingDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })

/** Best-effort: logs and returns false on any failure, never throws. */
export async function emailOrderConfirmation(intent: Stripe.PaymentIntent, rec: Recorded, to: Contact): Promise<boolean> {
  if (!to.email) return false
  try {
    const order = await prisma.order.findUnique({
      where:  { id: rec.orderId },
      select: {
        subtotal: true, discountAmount: true, total: true, store: { select: { name: true } },
        items: { select: {
          itemType: true, quantity: true, unitPrice: true, totalPrice: true,
          tyre:  { select: { brand: true, model: true, tyreSize: { select: { width: true, profile: true, rimDiameter: true, loadIndex: true, speedRating: true } } } },
          wheel: { select: { brand: true, model: true, diameter: true, width: true, pcd: true } },
        } },
      },
    })
    if (!order) return false

    const m = intent.metadata ?? {}
    const products = order.items.filter(i => i.itemType === 'tyre' || i.itemType === 'wheel')
    const items = products.map(i => {
      const row = i.tyre ?? i.wheel
      let sub = ''
      if (i.tyre?.tyreSize) {
        const ts = i.tyre.tyreSize
        sub = `${ts.width}/${ts.profile}R${ts.rimDiameter}${ts.loadIndex && ts.speedRating ? ` · ${ts.loadIndex}${ts.speedRating}` : ''}`
      } else if (i.wheel) {
        sub = `${i.wheel.diameter}"×${Number(i.wheel.width)} · ${i.wheel.pcd}`
      }
      return {
        name: `${row?.brand ?? ''} ${row?.model ?? ''}`.trim() || (i.itemType === 'tyre' ? 'Tyre' : 'Wheel'),
        sub, qty: i.quantity, unitPrice: Number(i.unitPrice), total: Number(i.totalPrice),
      }
    })
    const total     = Number(order.total)
    const itemCount = fittingPositions(products.map(i => ({ productType: i.itemType, quantity: i.quantity })))

    return await sendOrderConfirmation({
      to: to.email, customerName: to.name, orderNumber: rec.orderNumber, items,
      subtotal: Number(order.subtotal),
      VAT:      m.VATCents != null ? Number(m.VATCents) / 100 : Math.round(vatIncluded(total) * 100) / 100,
      fitting:  Number(m.fittingCents || 0) / 100,
      discount: Number(order.discountAmount),
      total,
      fulfilMethod: m.fulfilMethod === 'pickup' ? 'pickup' : 'fit',
      fitCount:  Number(m.fitCount || 0) || itemCount, itemCount,
      storeName: order.store.name,
      fittingSlot: rec.fitting ? `${fittingDay(rec.fitting.date)} at ${rec.fitting.time}` : undefined,
    })
  } catch (e) {
    console.error(`[order-email] confirmation for ${rec.orderNumber} failed`, e)
    return false
  }
}
