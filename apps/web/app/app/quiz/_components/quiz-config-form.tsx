'use client'

import { useState } from 'react'
import type { ExamSubjectOption } from '@/lib/queries/exam-subjects'
import type { SubjectOption } from '@/lib/queries/quiz-query-types'
import { useExamStart } from '../_hooks/use-exam-start'
import { useQuizConfig } from '../_hooks/use-quiz-config'
import type { PreloadPromise } from '../types'
import { DiscoveryModePanel } from './discovery-mode-panel'
import { QuizSetupCard } from './quiz-setup-card'
import { QuizStartActions } from './quiz-start-actions'
import { TopicTreeColumn } from './topic-tree-column'

type QuizConfigFormProps = {
  userId: string
  subjects: SubjectOption[]
  examSubjects: ExamSubjectOption[]
  preload?: PreloadPromise
  subjectsFailed?: boolean
}

export function QuizConfigForm(props: Readonly<QuizConfigFormProps>) {
  const { userId, subjects, examSubjects, preload, subjectsFailed } = props
  const config = useQuizConfig({ subjects, preload })
  const [examSubjectId, setExamSubjectId] = useState('')
  const exam = useExamStart({ subjectId: examSubjectId, examSubjects })

  if (config.mode === 'discovery' && !subjectsFailed)
    return (
      <DiscoveryModePanel
        mode={config.mode}
        onModeChange={config.setMode}
        examAvailable={examSubjects.length > 0}
        subjects={subjects}
        userId={userId}
        preload={preload}
      />
    )

  return (
    <div className="flex flex-col gap-stack lg:grid lg:grid-cols-(--layout-setup) lg:grid-rows-(--layout-setup-rows) lg:items-start lg:gap-x-section">
      <div className="lg:col-start-1 lg:row-start-1">
        <QuizSetupCard
          config={config}
          subjects={subjects}
          examSubjects={examSubjects}
          examSubjectId={examSubjectId}
          onExamSubjectChange={setExamSubjectId}
          subjectsFailed={subjectsFailed}
        />
      </div>
      <TopicTreeColumn
        topicTree={config.topicTree}
        subjectId={config.subjectId}
        filteredByTopic={config.filteredByTopic}
        filteredBySubtopic={config.filteredBySubtopic}
        hidden={subjectsFailed || config.mode === 'exam'}
      />
      <QuizStartActions
        config={config}
        exam={exam}
        examSubjectId={examSubjectId}
        subjectsFailed={subjectsFailed}
      />
    </div>
  )
}
