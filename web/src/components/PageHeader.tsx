import type { ReactNode } from 'react'

interface PageHeaderProps {
  title: string
  subtitle: string
  meta?: ReactNode
}

export function PageHeader({ title, subtitle, meta }: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-col gap-5 md:mb-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{title}</h1>
        <p className="mt-1 max-w-4xl text-lg text-muted-foreground">{subtitle}</p>
      </div>
      {meta}
    </div>
  )
}
