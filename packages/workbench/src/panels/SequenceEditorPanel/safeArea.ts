import {useEffect, useState} from 'react'

export type SafeAreaInsets = {
  right: number
  bottom: number
  left: number
}

const emptyInsets: SafeAreaInsets = {
  right: 0,
  bottom: 0,
  left: 0,
}

export const timelineSafeArea = {
  right: 'env(safe-area-inset-right, 0px)',
  bottom: 'env(safe-area-inset-bottom, 0px)',
  left: 'env(safe-area-inset-left, 0px)',
}

function paddingPixels(value: string): number {
  return Math.max(0, parseFloat(value) || 0)
}

export function readSafeAreaInsets(
  style: Pick<
    CSSStyleDeclaration,
    'paddingRight' | 'paddingBottom' | 'paddingLeft'
  >,
): SafeAreaInsets {
  return {
    right: paddingPixels(style.paddingRight),
    bottom: paddingPixels(style.paddingBottom),
    left: paddingPixels(style.paddingLeft),
  }
}

export function useSafeAreaInsets(): SafeAreaInsets {
  const [insets, setInsets] = useState(emptyInsets)

  useEffect(() => {
    const probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    Object.assign(probe.style, {
      position: 'fixed',
      left: '0',
      bottom: '0',
      width: '0',
      height: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
      paddingRight: timelineSafeArea.right,
      paddingBottom: timelineSafeArea.bottom,
      paddingLeft: timelineSafeArea.left,
    })
    document.body.appendChild(probe)

    const update = () => {
      const next = readSafeAreaInsets(getComputedStyle(probe))
      setInsets((prev) =>
        prev.right === next.right &&
        prev.bottom === next.bottom &&
        prev.left === next.left
          ? prev
          : next,
      )
    }
    update()

    const resizeObserver =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(update)
    resizeObserver?.observe(probe, {box: 'border-box'})
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    window.visualViewport?.addEventListener('resize', update)

    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
      window.visualViewport?.removeEventListener('resize', update)
      probe.remove()
    }
  }, [])

  return insets
}
