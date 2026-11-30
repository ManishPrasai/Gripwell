/* Number plate → one of our cars. The plate API (Zyfy) gives make, model and
   year but no tyre size, so the size comes from our own fitment data. */

export interface PlateVehicle { registration: string; make: string; model: string | null; year: number | null }
type CarLike = { make: string; model: string; years: number[] }

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** "ab12 cde" → "AB12CDE"; null unless it could be a UK plate (2–8 letters/digits). */
export function normalisePlate(raw: string): string | null {
  const p = squash(raw)
  return /^[A-Z0-9]{2,8}$/.test(p) && /[0-9]/.test(p) && /[A-Z]/.test(p) ? p : null
}

/**
 * Index into `cars` of the best match, or null.
 * Make must match. The DVSA model ("GOLF GTI", "3 SERIES 320D") must start with
 * our model; the longest model wins, so a Golf GTI isn't sold Golf tyres.
 * Years outside our range still match the car; the caller decides what that means.
 */
export function matchCar(cars: CarLike[], v: Pick<PlateVehicle, 'make' | 'model'>): number | null {
  if (!v.model) return null
  const make = squash(v.make), model = squash(v.model)
  let best: number | null = null
  cars.forEach((c, i) => {
    if (squash(c.make) !== make || !model.startsWith(squash(c.model))) return
    if (best === null || squash(c.model).length > squash(cars[best].model).length) best = i
  })
  return best
}
