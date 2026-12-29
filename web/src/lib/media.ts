import { useSyncExternalStore } from 'react'

// Tailwind's md breakpoint: tablets and up.
const WIDE_QUERY = '(min-width: 48rem)'

const STILL_QUERY = '(prefers-reduced-motion: reduce)'

const subscribeTo =
  (media: string) =>
  (onChange: () => void): (() => void) => {
    const query = window.matchMedia(media)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }

const subscribeWide = subscribeTo(WIDE_QUERY)
const subscribeStill = subscribeTo(STILL_QUERY)
const isWide = (): boolean => window.matchMedia(WIDE_QUERY).matches
const isStill = (): boolean => window.matchMedia(STILL_QUERY).matches

/** True on tablet and desktop widths, false on phones. */
export const useWideScreen = (): boolean => useSyncExternalStore(subscribeWide, isWide)

/** True when the reader asked the system for less motion. */
export const usePrefersReducedMotion = (): boolean => useSyncExternalStore(subscribeStill, isStill)
