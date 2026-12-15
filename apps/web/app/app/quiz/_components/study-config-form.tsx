'use client'

import type { ReactNode } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { FieldError } from '@/components/ui/field-error'
import type { SubjectOption } from '@/lib/queries/quiz-query-types'
import { useStudyConfig } from '../_hooks/use-study-config'
import type { PreloadPromise } from '../types'
import { QuestionCount } from './question-count'
import { QuestionFilters } from './question-filters'
import { StartButton } from './start-button'
import { SubjectSelect } from './subject-select'
import { TopicTreeColumn } from './topic-tree-column'

export function StudyConfigForm({
  userId,
  subjects,
  preload,
  unseenLabel,
  header,
}: Readonly<{
  userId: string
  subjects: SubjectOption[]
  preload?: PreloadPromise
  unseenLabel?: string
  /** Optional slot rendered at the top of Card 1 (e.g. the Discovery ModeToggle). */
  header?: ReactNode
}>) {
  const config = useStudyConfig({ userId, subjects, preload })

  return (
    <div className="flex flex-col gap-stack lg:grid lg:grid-cols-(--layout-setup) lg:grid-rows-(--layout-setup-rows) lg:items-start lg:gap-x-section">
      <div className="lg:col-start-1 lg:row-start-1">
        <Card>
          <CardContent className="space-y-stack-lg">
            {header}
            <SubjectSelect
              subjects={subjects}
              value={config.subjectId}
              onValueChange={config.handleSubjectChange}
            />
            {config.subjectId && (
              <QuestionFilters
                value={config.filters}
                onValueChange={config.setFilters}
                calcMode={config.calcMode}
                onCalcModeChange={config.setCalcMode}
                imageMode={config.imageMode}
                onImageModeChange={config.setImageMode}
                unseenLabel={unseenLabel}
              />
            )}
          </CardContent>
        </Card>
      </div>

      <TopicTreeColumn
        topicTree={config.topicTree}
        subjectId={config.subjectId}
        filteredByTopic={config.filteredByTopic}
        filteredBySubtopic={config.filteredBySubtopic}
      />

      <div className="space-y-stack lg:col-start-1 lg:row-start-2 lg:sticky lg:top-section">
        {config.subjectId && (
          <Card>
            <CardContent>
              <QuestionCount
                value={config.count}
                max={config.availableCount}
                onValueChange={config.setCount}
              />
            </CardContent>
          </Card>
        )}

        <FieldError role="alert">{config.error}</FieldError>
        {config.authError && (
          <FieldError role="alert">Session expired. Please refresh the page.</FieldError>
        )}
        {config.countError && (
          <FieldError role="alert">
            We couldn&apos;t count the questions. Please refresh the page.
          </FieldError>
        )}

        <StartButton
          disabled={
            !config.subjectId ||
            config.availableCount === 0 ||
            config.loading ||
            config.isPending ||
            config.authError ||
            config.countError
          }
          loading={config.loading}
          label="Start discovery"
          loadingLabel="Loading..."
          onClick={config.handleStart}
        />
      </div>
    </div>
  )
}
