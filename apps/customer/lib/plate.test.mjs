// Plate normalising and car matching. Run: npm test -w customer
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalisePlate, matchCar } from './plate.ts'

const CARS = [
  { make: 'Volkswagen', model: 'Golf', years: [2020, 2021] },
  { make: 'Volkswagen', model: 'Golf GTI', years: [2020, 2021] },
  { make: 'Mercedes-Benz', model: 'C-Class', years: [2018] },
  { make: 'BMW', model: '3 Series', years: [2019] },
]

test('plates: spaces and case are ignored, junk is refused', () => {
  assert.equal(normalisePlate(' ab12 cde '), 'AB12CDE')
  assert.equal(normalisePlate('A1'), 'A1')
  assert.equal(normalisePlate('ABCDEFG'), null)        // no digit
  assert.equal(normalisePlate('AB12CDEFG'), null)      // too long
  assert.equal(normalisePlate('<script>'), null)
})

test('cars: make must match, longest model prefix wins', () => {
  assert.equal(matchCar(CARS, { make: 'VOLKSWAGEN', model: 'GOLF' }), 0)
  assert.equal(matchCar(CARS, { make: 'VOLKSWAGEN', model: 'GOLF GTI' }), 1)
  assert.equal(matchCar(CARS, { make: 'VOLKSWAGEN', model: 'GOLF MATCH TSI' }), 0)
  assert.equal(matchCar(CARS, { make: 'MERCEDES-BENZ', model: 'C CLASS' }), 2)
  assert.equal(matchCar(CARS, { make: 'BMW', model: '3 SERIES 320D' }), 3)
  assert.equal(matchCar(CARS, { make: 'VOLVO', model: 'XC60' }), null)
  assert.equal(matchCar(CARS, { make: 'BMW', model: null }), null)
})
