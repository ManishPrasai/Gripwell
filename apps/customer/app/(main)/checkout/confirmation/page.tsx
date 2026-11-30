'use client'

import { Suspense, useState, useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { money } from '../../../../lib/fitting'
import { STORES } from '../../../../lib/stores'

// ── Order progress steps ──────────────────────────────────────────────────────
const STEPS = [
  { label: 'Order Confirmed', done: true  },
  { label: 'Items Dispatched', done: false },
  { label: 'Arrived at Store', done: false },
  { label: 'Fitted & Ready',   done: false },
]

// ── Main confirmation content (uses useSearchParams — requires Suspense) ──────
function ConfirmationContent() {
  const params      = useSearchParams()
  const orderNumber = params.get('order') ?? '—'
  const totalStr    = params.get('total')
  const total       = totalStr ? parseFloat(totalStr) : null
  const orderDate   = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  // The fitting appointment the order recorder booked (lib/record-order.ts).
  const fitDate     = params.get('fitDate')
  const fitTime     = params.get('fitTime')
  const fitMoved    = params.get('moved') === '1'
  const fitLost     = params.get('fitLost') === '1'
  const fitDay      = fitDate && /^\d{4}-\d{2}-\d{2}$/.test(fitDate)
    ? new Date(`${fitDate}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
    : null

  const [store, setStore] = useState({ name: 'Gripwell Camden', address: '14 Kentish Town Rd, Camden NW1 9NX', phone: '+44 20 7946 0101' })

  useEffect(() => {
    // The branch the order was recorded at wins over whatever the basket last saved.
    const booked = STORES.find(b => b.name === params.get('branch'))
    if (booked) { setStore({ name: booked.name, address: `${booked.address}, ${booked.suburb}`, phone: booked.tel }); return }
    try {
      const raw = localStorage.getItem('gw_selected_store')
      if (raw) {
        const s = JSON.parse(raw)
        setStore({
          name:    s.name,
          address: `${s.address}, ${s.suburb} ${s.state} ${s.postcode}`,
          phone:   s.phone ?? '',
        })
      }
    } catch {}
  }, [params])

  return (
    <main style={{ background: '#1A1D23', minHeight: '100vh', paddingTop: '40px', paddingBottom: '80px', color: '#FAF9F5' }}>

      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <div style={{ textAlign: 'center', padding: '40px 24px 56px' }}>

        {/* Glow ring + checkmark */}
        <div style={{
          width: '88px', height: '88px', borderRadius: '50%',
          background: 'rgba(25,210,106,0.1)',
          border: '2px solid #19D26A',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          margin: '0 auto 28px',
          boxShadow: '0 0 0 12px rgba(25,210,106,0.05), 0 0 40px rgba(25,210,106,0.15)',
        }}>
          <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#19D26A" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>

        <p style={{
          fontFamily: 'var(--gw-font)', fontSize: '12px',
          fontWeight: 700, letterSpacing: '0.22em', color: '#19D26A',
          textTransform: 'uppercase', marginBottom: '12px',
        }}>
          Payment Successful
        </p>

        <h1 style={{
          fontFamily: 'var(--gw-font)',
          fontSize: 'clamp(32px, 5vw, 52px)', fontWeight: 800,
          letterSpacing: '-0.02em', lineHeight: 1.05,
          color: '#FAF9F5', margin: '0 0 16px',
        }}>
          Thank You For Your Order!
        </h1>

        <p style={{
          fontFamily: 'var(--gw-font)', fontSize: '16px',
          color: '#7BA88A', maxWidth: '480px', margin: '0 auto 32px', lineHeight: 1.8,
        }}>
          {fitDay && fitTime
            ? <>Your fitting bay is booked for {fitDay} at {fitTime}. Bring your car to the branch.</>
            : fitLost
              ? <>Your order is paid. The branch will call you to book a fitting time.</>
              : <>Your order is paid. We&apos;ll call you when it&apos;s ready to collect.</>}
        </p>

        {/* Order reference pill */}
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: '12px',
          background: 'rgba(255,255,255,0.04)',
          border: '1px solid rgba(255,255,255,0.09)',
          borderRadius: '999px', padding: '11px 22px',
        }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7BA88A" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
          <span style={{ fontFamily: 'var(--gw-font)', fontSize: '13px', color: '#7BA88A', fontWeight: 500 }}>
            Order Reference
          </span>
          <span style={{
            fontFamily: 'var(--gw-font)', fontSize: '14px',
            color: '#FAF9F5', fontWeight: 800, letterSpacing: '0.08em',
          }}>
            {orderNumber}
          </span>
        </div>
      </div>

      {/* ── Detail cards ─────────────────────────────────────────────────── */}
      <div style={{
        maxWidth: '900px', margin: '0 auto', padding: '0 20px',
        display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: '16px',
      }}>

        {/* Order summary */}
        <div style={{
          background: '#142019', borderRadius: '20px',
          border: '1px solid rgba(25,210,106,0.1)', padding: '28px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
            <div style={{
              width: '38px', height: '38px', borderRadius: '10px',
              background: 'rgba(25,210,106,0.1)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>
              <i className="ti ti-receipt" style={{ fontSize: '18px', color: '#19D26A' }} aria-hidden="true" />
            </div>
            <h2 style={{ fontFamily: 'var(--gw-font)', fontWeight: 800, fontSize: '16px', color: '#FAF9F5', margin: 0 }}>
              Order Summary
            </h2>
          </div>

          {([
            { label: 'Order Number', value: orderNumber,    mono: true  },
            { label: 'Date',         value: orderDate                   },
            { label: 'Payment',      value: 'Card via Stripe (GBP)'    },
            total !== null
              ? { label: 'Total Charged', value: `${money(total)} incl. VAT`, highlight: true }
              : null,
          ] as ({ label: string; value: string; mono?: boolean; highlight?: boolean } | null)[])
            .filter((r): r is { label: string; value: string; mono?: boolean; highlight?: boolean } => r !== null)
            .map(row => (
              <div
                key={row.label}
                style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  paddingBottom: '13px', marginBottom: '13px',
                  borderBottom: '1px solid rgba(255,255,255,0.05)',
                }}
              >
                <span style={{ fontFamily: 'var(--gw-font)', fontSize: '13px', color: '#5A8066', fontWeight: 500 }}>
                  {row.label}
                </span>
                <span style={{
                  fontFamily: row.mono ? 'var(--gw-font)' : 'var(--gw-font)',
                  fontSize:   row.highlight ? '20px' : '13px',
                  color:      row.highlight ? '#FF5A1F' : '#D4E8DA',
                  fontWeight: row.highlight ? 900 : 600,
                  letterSpacing: row.mono ? '0.06em' : undefined,
                }}>
                  {row.value}
                </span>
              </div>
            ))
          }
        </div>

        {/* Fitting station */}
        <div style={{
          background: '#142019', borderRadius: '20px',
          border: '1px solid rgba(25,210,106,0.1)', padding: '28px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
            <div style={{
              width: '38px', height: '38px', borderRadius: '10px',
              background: 'rgba(255,90,31,0.1)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>
              <i className="ti ti-map-pin" style={{ fontSize: '18px', color: '#FF5A1F' }} aria-hidden="true" />
            </div>
            <h2 style={{ fontFamily: 'var(--gw-font)', fontWeight: 800, fontSize: '16px', color: '#FAF9F5', margin: 0 }}>
              Fitting Station
            </h2>
          </div>

          <p style={{ fontFamily: 'var(--gw-font)', fontWeight: 800, fontSize: '18px', color: '#FAF9F5', marginBottom: '6px' }}>
            {store.name}
          </p>
          <p style={{ fontFamily: 'var(--gw-font)', fontSize: '13px', color: '#5A8066', lineHeight: 1.7, marginBottom: '16px' }}>
            {store.address}
          </p>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '24px' }}>
            <i className="ti ti-phone" style={{ fontSize: '14px', color: '#5A8066' }} aria-hidden="true" />
            <span style={{ fontFamily: 'var(--gw-font)', fontSize: '13px', color: '#7BA88A' }}>{store.phone}</span>
          </div>

          {/* Fitting appointment (or what happens next) */}
          <div style={{
            background: 'rgba(25,210,106,0.05)',
            border: '1px solid rgba(25,210,106,0.14)',
            borderRadius: '12px', padding: '14px 16px',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
              <i className={`ti ${fitDay ? 'ti-calendar-check' : 'ti-phone'}`} style={{ fontSize: '15px', color: '#19D26A' }} aria-hidden="true" />
              <span style={{ fontFamily: 'var(--gw-font)', fontWeight: 700, fontSize: '13px', color: '#19D26A' }}>
                {fitDay && fitTime ? 'Fitting booked' : fitLost ? 'We’ll call you to book fitting' : 'Ready to collect'}
              </span>
            </div>
            {fitDay && fitTime ? (
              <p style={{ fontFamily: 'var(--gw-font)', fontSize: '13px', color: '#D4E8DA', margin: 0, lineHeight: 1.65 }}>
                <strong style={{ color: '#FAF9F5', fontSize: '15px' }}>{fitDay}, {fitTime}</strong><br />
                Bring your car to the branch. Fitting and balancing take about an hour.
                {fitMoved && <><br /><span style={{ color: '#FFB38F' }}>The time you picked was taken while you were paying, so we booked the next free bay that day.</span></>}
              </p>
            ) : fitLost ? (
              <p style={{ fontFamily: 'var(--gw-font)', fontSize: '13px', color: '#D4E8DA', margin: 0, lineHeight: 1.65 }}>
                The last bay that day was taken while you were paying. The branch will call you to book another time.
              </p>
            ) : (
              <p style={{ fontFamily: 'var(--gw-font)', fontSize: '13px', color: '#D4E8DA', margin: 0, lineHeight: 1.65 }}>
                We&apos;ll call you when your order is ready to collect.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ── Progress tracker ─────────────────────────────────────────────── */}
      <div style={{ maxWidth: '900px', margin: '16px auto 0', padding: '0 20px' }}>
        <div style={{
          background: '#142019', borderRadius: '20px',
          border: '1px solid rgba(25,210,106,0.1)', padding: '28px 32px',
        }}>
          <h2 style={{
            fontFamily: 'var(--gw-font)', fontWeight: 800,
            fontSize: '15px', color: '#FAF9F5', marginBottom: '30px',
          }}>
            Order Progress
          </h2>

          <div style={{ display: 'flex', alignItems: 'flex-start' }}>
            {STEPS.map((step, i) => (
              <div
                key={step.label}
                style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative' }}
              >
                {/* Connector line between steps */}
                {i < STEPS.length - 1 && (
                  <div style={{
                    position: 'absolute', top: '17px', left: '50%', right: '-50%', height: '2px',
                    background: step.done ? 'rgba(25,210,106,0.5)' : 'rgba(255,255,255,0.07)',
                  }} />
                )}

                {/* Step circle */}
                <div style={{
                  width: '34px', height: '34px', borderRadius: '50%', zIndex: 1, marginBottom: '10px',
                  background: step.done ? '#19D26A' : 'rgba(255,255,255,0.05)',
                  border: `2px solid ${step.done ? '#19D26A' : 'rgba(255,255,255,0.1)'}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  boxShadow: step.done ? '0 0 16px rgba(25,210,106,0.3)' : 'none',
                }}>
                  {step.done
                    ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1A1D23" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )
                    : <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: 'rgba(255,255,255,0.15)' }} />
                  }
                </div>

                <p style={{
                  fontFamily: 'var(--gw-font)',
                  fontSize: '11px',
                  fontWeight: step.done ? 700 : 500,
                  color: step.done ? '#19D26A' : '#3D5C48',
                  textAlign: 'center', margin: 0, lineHeight: 1.45,
                  maxWidth: '80px',
                }}>
                  {step.label}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── What happens next ────────────────────────────────────────────── */}
      <div style={{ maxWidth: '900px', margin: '16px auto 0', padding: '0 20px' }}>
        <div style={{
          background: '#142019', borderRadius: '20px',
          border: '1px solid rgba(25,210,106,0.1)', padding: '28px 32px',
        }}>
          <h2 style={{
            fontFamily: 'var(--gw-font)', fontWeight: 800,
            fontSize: '15px', color: '#FAF9F5', marginBottom: '20px',
          }}>
            What Happens Next
          </h2>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {[
              {
                icon: 'ti-mail',
                color: '#19D26A',
                title: 'Order confirmation email',
                body: 'A receipt with your order details will be sent to your email address shortly.',
              },
              {
                icon: 'ti-truck',
                color: '#FF5A1F',
                title: 'Tyres dispatched to store',
                body: 'Your tyres are shipped directly to your chosen Gripwell store. Estimated arrival: 2–3 business days.',
              },
              {
                icon: 'ti-phone',
                color: '#3B82F6',
                title: "We'll call to confirm your appointment",
                body: 'Once your tyres arrive, our team will call you to lock in a fitting time that suits you.',
              },
            ].map(item => (
              <div key={item.title} style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
                <div style={{
                  width: '36px', height: '36px', borderRadius: '10px', flexShrink: 0, marginTop: '1px',
                  background: `${item.color}18`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <i className={`ti ${item.icon}`} style={{ fontSize: '17px', color: item.color }} aria-hidden="true" />
                </div>
                <div>
                  <p style={{ fontFamily: 'var(--gw-font)', fontWeight: 700, fontSize: '14px', color: '#D4E8DA', marginBottom: '4px' }}>
                    {item.title}
                  </p>
                  <p style={{ fontFamily: 'var(--gw-font)', fontSize: '13px', color: '#5A8066', margin: 0, lineHeight: 1.65 }}>
                    {item.body}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── CTAs ─────────────────────────────────────────────────────────── */}
      <div style={{
        maxWidth: '900px', margin: '28px auto 0', padding: '0 20px',
        display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap',
      }}>
        <Link
          href="/"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: '8px',
            background: '#FF5A1F', color: '#fff',
            padding: '13px 30px', borderRadius: '999px',
            textDecoration: 'none',
            fontFamily: 'var(--gw-font)', fontWeight: 700, fontSize: '14px',
            letterSpacing: '0.01em',
          }}
        >
          Continue Shopping
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
          </svg>
        </Link>

        <button
          disabled
          title="Coming soon"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: '8px',
            background: 'rgba(255,255,255,0.04)',
            color: '#3D5C48',
            padding: '13px 30px', borderRadius: '999px',
            border: '1px solid rgba(255,255,255,0.07)',
            fontFamily: 'var(--gw-font)', fontWeight: 700, fontSize: '14px',
            cursor: 'not-allowed',
          }}
        >
          <i className="ti ti-package" style={{ fontSize: '15px' }} aria-hidden="true" />
          Track Order
          <span style={{ fontSize: '11px', fontWeight: 500, opacity: 0.6 }}>(coming soon)</span>
        </button>
      </div>

    </main>
  )
}

// ── Skeleton shown while useSearchParams resolves ─────────────────────────────
function ConfirmationSkeleton() {
  return (
    <main style={{
      background: '#1A1D23', minHeight: '100vh',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <p style={{ fontFamily: 'var(--gw-font)', fontSize: '14px', color: '#3D5C48' }}>
        Loading your confirmation…
      </p>
    </main>
  )
}

// ── Page export — Suspense required by Next.js for useSearchParams ────────────
export default function ConfirmationPage() {
  return (
    <Suspense fallback={<ConfirmationSkeleton />}>
      <ConfirmationContent />
    </Suspense>
  )
}
