import { describe, expect, it } from 'vitest'

import { fit, rangeOf, withUnit } from './controls'
import { shapesOf, viewBoxOf } from './drawing'

const node = (component: string, props: Record<string, unknown>) => ({ key: component, component, props })
const paint = (name: string) => `<${name}>`
const one = (component: string, props: Record<string, unknown>) => shapesOf([node(component, props)], paint)[0]

describe('shapesOf', () => {
  it('gives numbers, theme colours and plain ones', () => {
    expect(one('circle', { r: '4', cx: '1.5', fill: 'info', stroke: '#fff', strokeWidth: '2' })?.attributes).toEqual({
      r: 4, cx: 1.5, fill: '<info>', stroke: '#fff', strokeWidth: 2,
    })
  })

  it('drops a shape whose sizes did not work out, and attributes that could reach out', () => {
    expect(one('circle', { r: 'NaN' })).toBeUndefined()
    expect(one('rect', { width: '-3', height: '2' })).toBeUndefined()
    expect(one('path', { d: 'M0 NaN L3 4' })).toBeUndefined()
    expect(one('polygon', { points: '0,0 1,undefined' })).toBeUndefined()
    expect(one('path', { d: 'M0 0L3 4', fill: 'url(https://x.test/#a)', transform: 'javascript:1' })?.attributes).toEqual({ d: 'M0 0L3 4' })
  })

  it('draws lines and text in ink that shows on either theme', () => {
    expect(one('line', { x1: '0', y1: '0', x2: '1', y2: '1' })?.attributes.stroke).toBe('<text>')
    expect(one('text', { text: 'A', transform: 'rotate(-30 10 10)' })).toMatchObject({ text: 'A', attributes: { fontSize: 14, transform: 'rotate(-30 10 10)' } })
  })

  it('reads a viewBox or none', () => {
    expect(viewBoxOf('0 0 400, 200')).toEqual({ x: 0, y: 0, width: 400, height: 200 })
    expect(viewBoxOf('0 0 400')).toBeNull()
    expect(viewBoxOf('0 0 0 200')).toBeNull()
  })
})

describe('controls', () => {
  it('fits a value to its steps and range', () => {
    expect(fit(0.30000000000000004, { step: 0.1 })).toBe(0.3)
    expect(fit(8, { min: 1, max: 10, step: 3 })).toBe(7)
    expect(fit(99, { max: 10 })).toBe(10)
  })

  it('makes a range that can be dragged', () => {
    expect(rangeOf({ min: 5, max: 5, step: 0 })).toEqual({ min: 5, max: 6, step: 1 })
  })

  it('writes units as they are written', () => {
    expect([withUnit(3, 'g'), withUnit(40, '%'), withUnit(21, '°C'), withUnit(2, '')]).toEqual(['3 g', '40%', '21°C', '2'])
  })
})
