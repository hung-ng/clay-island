import { describe, expect, it } from 'vitest'
import { POWER_IDS, powerGlyphMarkup } from './tray'

it('places Wind fourth and Nudge fifth so their shortcuts follow their slots', () => {
  expect(POWER_IDS).toEqual(['meteor', 'lightning', 'rain', 'wind', 'nudge'])
})

describe('power glyph markup', () => {
  it('keeps the Nudge thumbprint decorative', () => {
    const markup = powerGlyphMarkup('nudge')
    expect(markup).toContain('class="power-glyph" aria-hidden="true"')
    expect(markup).toContain('class="nudge-print"')
    expect(markup.match(/class="nudge-ridge"/g)).toHaveLength(3)
  })

  it.each([
    ['meteor', 'meteor-rock'],
    ['lightning', 'lightning-bolt'],
    ['rain', 'rain-cloud'],
  ] as const)('keeps the %s illustration decorative', (power, part) => {
    const markup = powerGlyphMarkup(power)
    expect(markup).toContain('class="power-glyph" aria-hidden="true"')
    expect(markup).toContain(`class="${part}"`)
  })

  it('keeps the Wind pinwheel decorative', () => {
    const markup = powerGlyphMarkup('wind')
    expect(markup).toContain('class="power-glyph" aria-hidden="true"')
    expect(markup.match(/class="wind-blade"/g)).toHaveLength(4)
    expect(markup).toContain('class="wind-pin"')
  })
})
