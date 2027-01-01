// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useReaderPageZoom } from './useReaderPageZoom'

const original = {
  inner: window.innerWidth,
  outer: window.outerWidth,
  scale: window.devicePixelRatio
}

function setWidths(outer: number, inner: number): void {
  Object.defineProperty(window, 'outerWidth', { configurable: true, value: outer })
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: inner })
}

function setScale(scale: number): void {
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: scale })
}

function resize(): void {
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

function frames(count: number): void {
  act(() => {
    for (let index = 0; index < count; index += 1) vi.advanceTimersToNextFrame()
  })
}

/** Mounts the hook in a window of the given widths and waits until it stops measuring. */
function mountSettled(outer: number, inner: number) {
  const root = document.createElement('section')
  setWidths(outer, inner)
  const view = renderHook(() => useReaderPageZoom({ current: root }))
  act(() => {
    vi.advanceTimersByTime(3000)
  })
  return { view, zoom: () => Number(root.style.getPropertyValue('--rr-page-zoom')) }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
})

afterEach(() => {
  vi.useRealTimers()
  setWidths(original.outer, original.inner)
  setScale(original.scale)
})

describe('useReaderPageZoom', () => {
  it('follows the page zoom and stops after unmount', () => {
    const root = document.createElement('section')
    const zoom = () => root.style.getPropertyValue('--rr-page-zoom')
    setWidths(1280, 1280)
    const view = renderHook(() => useReaderPageZoom({ current: root }))
    expect(Number(zoom())).toBe(1)

    // Zooming out to 80% widens the CSS viewport while the window keeps its size.
    setWidths(1280, 1600)
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(Number(zoom())).toBe(0.8)

    view.unmount()
    setWidths(1280, 1024)
    window.dispatchEvent(new Event('resize'))
    expect(Number(zoom())).toBe(0.8)
  })

  it('assumes no zoom while the window reports no size', () => {
    const root = document.createElement('section')
    setWidths(0, 0)
    renderHook(() => useReaderPageZoom({ current: root }))
    expect(Number(root.style.getPropertyValue('--rr-page-zoom'))).toBe(1)
  })

  it.each([1, 2, 10, 40])(
    'corrects itself when the window width arrives %i frames after the resize event',
    (delay) => {
      const { zoom } = mountSettled(1520, 1520)
      setWidths(1520, 820)
      resize()
      frames(delay)
      setWidths(820, 820)
      frames(1)
      expect(zoom()).toBe(1)
    }
  )

  it('corrects a late window width when the size and the zoom change together', () => {
    const { zoom } = mountSettled(1520, 1520)
    setWidths(1520, 656)
    resize()
    frames(3)
    setWidths(820, 656)
    frames(1)
    expect(zoom()).toBe(1.25)
  })

  it('keeps the zoom apart from the scale of the display', () => {
    setScale(2)
    const { zoom } = mountSettled(1280, 1280)
    // Moving to a 1x display changes the pixel ratio only.
    setScale(1)
    resize()
    frames(2)
    expect(zoom()).toBe(1)
    // A 200% page zoom there brings the pixel ratio back to its first value.
    setScale(2)
    setWidths(1280, 640)
    resize()
    expect(zoom()).toBe(2)
  })

  it('measures for a limited time, restarts on each resize and cancels on unmount', () => {
    const { view, zoom } = mountSettled(1520, 1520)
    expect(vi.getTimerCount()).toBe(0)

    setWidths(1520, 900)
    resize()
    frames(50)
    setWidths(1520, 820)
    resize()
    expect(vi.getTimerCount()).toBe(1)
    // More than the limit after the first resize, less than the limit after the last one.
    frames(30)
    setWidths(820, 820)
    frames(1)
    expect(zoom()).toBe(1)

    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
