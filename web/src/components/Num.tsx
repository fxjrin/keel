import { motion } from 'motion/react'

interface NumProps {
  value: string
  /** Fade the value in when it changes; off for the first load so nothing moves on arrival. */
  flash: boolean
  className?: string
}

export function Num({ value, flash, className }: NumProps) {
  return (
    <motion.span
      key={value}
      className={className}
      initial={flash ? { opacity: 0.35 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15, ease: 'easeOut' }}
    >
      {value}
    </motion.span>
  )
}
