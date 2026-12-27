'use client'

import { CircleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ZoomableImage } from './zoomable-image'

type QuestionFigureProps = {
  url: string
  /** Quiz runner only: the figure opens the in-page viewer instead of a new tab. */
  onOpen?: (from: HTMLElement) => void
}

/** The figure of a question. A figure that did not load is mounted again to load it again. */
export function QuestionFigure({ url, onOpen }: Readonly<QuestionFigureProps>) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  useEffect(() => {
    if (failedUrl === null) return
    const loadAgain = () => setFailedUrl(null)
    window.addEventListener('online', loadAgain)
    return () => window.removeEventListener('online', loadAgain)
  }, [failedUrl])

  if (failedUrl === url) {
    return (
      <div className="space-y-2">
        <Alert role="alert" tone="caution" size="compact">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>The figure did not load.</AlertDescription>
        </Alert>
        <Button type="button" variant="outline" size="sm" onClick={() => setFailedUrl(null)}>
          Load again
        </Button>
      </div>
    )
  }
  const onError = () => setFailedUrl(url)
  if (!onOpen) {
    return (
      <ZoomableImage
        src={url}
        alt="Question illustration"
        className="max-h-scroll-md"
        onError={onError}
      />
    )
  }
  return (
    <Button
      type="button"
      variant="bare"
      aria-label="Open figure viewer"
      onClick={(e) => onOpen(e.currentTarget)}
      className="inline-block cursor-zoom-in"
    >
      {/* biome-ignore lint/performance/noImgElement: raw img — Next.js Image requires known dimensions */}
      <img
        src={url}
        alt=""
        aria-hidden="true"
        onError={onError}
        className="max-h-scroll-md rounded-small border border-border object-contain"
      />
    </Button>
  )
}
