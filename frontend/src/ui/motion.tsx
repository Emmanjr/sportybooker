// Motion/react's one global setting: honour the device's reduced-motion preference, and honour booker's
// own setting on top of it.
import { MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'

export function BookerMotionProvider({ forceReduced, children }: {
  forceReduced?: boolean; children: ReactNode
}) {
  return <MotionConfig reducedMotion={forceReduced ? 'always' : 'user'}>{children}</MotionConfig>
}
