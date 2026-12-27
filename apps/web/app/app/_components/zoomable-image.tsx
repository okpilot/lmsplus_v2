/**
 * An image that opens its full-size file in a new tab; there is no zoom overlay. `noopener` keeps
 * the opened page away from `window.opener`.
 */
type ZoomableImageProps = {
  src: string
  alt: string
  className?: string
  onError?: () => void
}

export function ZoomableImage({ src, alt, className, onError }: Readonly<ZoomableImageProps>) {
  return (
    <a
      href={src}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open image in new tab: ${alt}`}
      className="inline-block cursor-zoom-in"
    >
      {/* biome-ignore lint/performance/noImgElement: raw img — Next.js Image requires known dimensions */}
      <img
        src={src}
        onError={onError}
        // Presentational: the anchor's aria-label is the link's accessible name,
        // so the image must not double-announce its own alt text.
        alt=""
        aria-hidden="true"
        className={`rounded-small border border-border object-contain ${className ?? ''}`}
      />
    </a>
  )
}
