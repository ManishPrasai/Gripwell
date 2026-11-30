/**
 * Frees what a paid order was holding, when staff cancel it or refund it in full:
 *  - its fitting appointment, so the bay shows free again on the storefront board
 *  - its stock, unless the tyres were already fitted (restock: false)
 *
 * The storefront takes both when it records the order (apps/customer
 * lib/record-order.ts). Call this once, on the order's first move into
 * CANCELLED or REFUNDED, inside the same transaction as that status change.
 */
import type { Prisma } from '@nova/database'

export async function releaseOrder(tx: Prisma.TransactionClient, orderId: string, opts: { restock: boolean }) {
  const appts = await tx.appointment.findMany({
    where:  { orderId, status: { in: ['PENDING', 'CONFIRMED'] } },
    select: { id: true, appointmentSlotId: true },
  })
  for (const a of appts) {
    await tx.appointment.update({ where: { id: a.id }, data: { status: 'CANCELLED' } })
    await tx.appointmentSlot.updateMany({
      where: { id: a.appointmentSlotId, currentBookings: { gt: 0 } },
      data:  { currentBookings: { decrement: 1 } },
    })
  }

  let restocked = 0
  if (opts.restock) {
    const items = await tx.orderItem.findMany({
      where:  { orderId, OR: [{ tyreId: { not: null } }, { wheelId: { not: null } }] },
      select: { tyreId: true, wheelId: true, quantity: true },
    })
    for (const i of items) {
      if (i.tyreId) await tx.tyre.update({ where: { id: i.tyreId }, data: { stockQuantity: { increment: i.quantity } } })
      else if (i.wheelId) await tx.wheel.update({ where: { id: i.wheelId }, data: { stockQuantity: { increment: i.quantity } } })
      restocked += i.quantity
    }
  }
  return { baysFreed: appts.length, restocked }
}
