import { type RouteId, type Tab, routeHref } from '@/lib/route'
import { SEGMENT_GROUP_CLASS, segmentClass } from '@/lib/utils'

interface PageTabsProps {
  label: string
  tabs: readonly Tab[]
  current: RouteId
}

/** Switches between the pages that share one menu entry. */
export function PageTabs({ label, tabs, current }: PageTabsProps) {
  return (
    <nav aria-label={label} className={SEGMENT_GROUP_CLASS}>
      {tabs.map((tab) => (
        <a
          key={tab.target}
          href={routeHref(tab.target)}
          aria-current={tab.target === current ? 'page' : undefined}
          className={segmentClass(tab.target === current)}
        >
          {tab.label}
        </a>
      ))}
    </nav>
  )
}
