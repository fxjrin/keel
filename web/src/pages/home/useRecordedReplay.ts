import { useEffect, useState } from 'react'
import { type VenueReplay, venueReplaySchema } from '@/api/types'

/** The recorded NGNC replay from evidence/, bundled so the story needs no service. */
export function useRecordedReplay(): VenueReplay | null {
  const [replay, setReplay] = useState<VenueReplay | null>(null)
  useEffect(() => {
    let mounted = true
    void import('../../../../evidence/replay/aqua-ngnc-usdc.json').then((module) => {
      const parsed = venueReplaySchema.safeParse(module.default)
      if (mounted && parsed.success) setReplay(parsed.data)
    })
    return () => {
      mounted = false
    }
  }, [])
  return replay
}
