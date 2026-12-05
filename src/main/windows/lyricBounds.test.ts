import { expect, test } from '@jest/globals'
import { visibleLyricBounds } from './lyricBounds'

const primary = { x: 0, y: 0, width: 2560, height: 1392 }
const above = { ...primary, y: -1440 }

test('recovers the reported off-screen rectangle inside the primary work area', () => {
  const saved = { x: 636, y: 1435, width: 569, height: 169 }
  const result = visibleLyricBounds(saved, [above, primary], primary)
  expect(result.y).toBeGreaterThanOrEqual(primary.y)
  expect(result.y + result.height).toBeLessThanOrEqual(primary.height)
  expect(visibleLyricBounds(result, [above, primary], primary)).toEqual(result)
})

test.each([0, -1435])('preserves valid positions including zero and negative coordinates', y => {
  const saved = { x: 0, y, width: 569, height: 169 }
  expect(visibleLyricBounds(saved, [above, primary], primary)).toEqual(saved)
})
