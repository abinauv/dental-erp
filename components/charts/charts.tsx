'use client'

import type { ReactNode } from 'react'
import dynamic from 'next/dynamic'

type Recharts = typeof import('./recharts')
type Draw = (recharts: Recharts) => ReactNode

const Drawn = dynamic<{ children: Draw }>(
  () =>
    import('./recharts').then(
      (recharts) =>
        function Drawn({ children }: { children: Draw }) {
          return <>{children(recharts)}</>
        }
    ),
  { ssr: false }
)

/**
 * A chart that appears after the rest of the page.
 *
 *   <Charts height={300}>
 *     {({ ResponsiveContainer, LineChart }) => <ResponsiveContainer …>…</ResponsiveContainer>}
 *   </Charts>
 *
 * recharts is a quarter of the page's code, and drawing with it takes a slow
 * computer a noticeable moment. This way the figures are on screen first. The
 * height is kept free so nothing moves when the chart arrives.
 */
export function Charts({ height, children }: { height: number; children: Draw }) {
  return (
    <div style={{ height }}>
      <Drawn>{children}</Drawn>
    </div>
  )
}
