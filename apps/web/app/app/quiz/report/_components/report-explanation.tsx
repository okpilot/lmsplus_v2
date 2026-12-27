'use client'

import { ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { MarkdownText } from '@/app/app/_components/markdown-text'
import { ZoomableImage } from '@/app/app/_components/zoomable-image'
import { InsetPanel } from '@/components/kit/inset-panel'
import { Button } from '@/components/ui/button'
import type { QuizReportQuestion } from '@/lib/queries/quiz-report'

export function ReportExplanation({ question }: Readonly<{ question: QuizReportQuestion }>) {
  const [expanded, setExpanded] = useState(false)
  if (!question.explanationText && !question.explanationImageUrl) return null

  return (
    <div className="mt-2">
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto px-0"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
      >
        {expanded ? 'Hide explanation' : 'Show explanation'}
        {expanded ? (
          <ChevronUp className="size-icon-sm" aria-hidden />
        ) : (
          <ChevronDown className="size-icon-sm" aria-hidden />
        )}
      </Button>

      {expanded && (
        <InsetPanel data-testid="explanation-panel" className="mt-2 space-y-2">
          {question.explanationImageUrl && (
            <ZoomableImage
              src={question.explanationImageUrl}
              alt="Explanation illustration"
              className="max-h-scroll-sm"
            />
          )}
          {question.explanationText && (
            <MarkdownText className="text-body text-muted-foreground">
              {question.explanationText}
            </MarkdownText>
          )}
        </InsetPanel>
      )}
    </div>
  )
}
