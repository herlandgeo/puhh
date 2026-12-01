import { describe, it, expect } from 'vitest'
import { escHtml, sisipkanCsp } from '../htmlAman'

describe('escHtml', () => {
  it('menetralkan markup dan kutip', () => {
    expect(escHtml('<img src=x onerror="a()">')).not.toMatch(/[<>"]/)
    expect(escHtml("a&b'")).toBe('a&#38;b&#39;')
    expect(escHtml(null)).toBe('')
    expect(escHtml(12)).toBe('12')
  })
})

describe('sisipkanCsp', () => {
  it('CSP mendahului isi apa pun', () => {
    for (const h of ['<!--<head>--><script>1</script>', '<html><head></head></html>', '<p>x</p>']) {
      const o = sisipkanCsp(h)
      expect(o.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"')).toBe(true)
      expect(o.endsWith(h)).toBe(true)
    }
  })
})
