'use client'

import { ModeToggle } from '@/app/app/quiz/_components/mode-toggle'
import { QuestionFilters } from '@/app/app/quiz/_components/question-filters'
import { StartButton } from '@/app/app/quiz/_components/start-button'
import { TopicTreeColumn } from '@/app/app/quiz/_components/topic-tree-column'
import { useQuizConfig } from '@/app/app/quiz/_hooks/use-quiz-config'
import { Card, CardContent } from '@/components/ui/card'
import type { SubjectOption, TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { VfrRtExamPanel } from './vfr-rt-exam-panel'
import { VfrRtPracticeSections } from './vfr-rt-practice-sections'

type VfrRtConfigFormProps = {
  subjectId: string
  subjects: SubjectOption[]
  initialTopics: TopicWithSubtopics[]
  initialTopicsFailed?: boolean
  exam: { available: boolean; questionCount: number | null }
}

type Config = ReturnType<typeof useQuizConfig>

function SettingsCard({
  config,
  isExam,
  examAvailable,
}: Readonly<{ config: Config; isExam: boolean; examAvailable: boolean }>) {
  return (
    <Card>
      <CardContent className="space-y-stack-lg">
        <ModeToggle
          value={config.mode}
          onValueChange={config.setMode}
          examAvailable={examAvailable}
          discoveryAvailable={false}
        />
        {!isExam && (
          <QuestionFilters
            value={config.filters}
            onValueChange={config.setFilters}
            calcMode={config.calcMode}
            onCalcModeChange={config.setCalcMode}
            imageMode={config.imageMode}
            onImageModeChange={config.setImageMode}
            unseenLabel="Unanswered"
            showCalcImageToggles={false}
          />
        )}
      </CardContent>
    </Card>
  )
}

/**
 * The setup form of VFR RT, with one fixed subject. It reuses the quiz setup hook and parts.
 * `subjectId` must be the real id of the RT subject: the start actions send it to the database.
 * `initialTopics` comes from the server, so the form does not load topics when it mounts.
 * Discovery shows but is disabled. Practice Exam needs an enabled `exam_configs` row for RT.
 */
export function VfrRtConfigForm({
  subjectId,
  subjects,
  initialTopics,
  initialTopicsFailed,
  exam,
}: Readonly<VfrRtConfigFormProps>) {
  const config = useQuizConfig({
    subjects,
    initialSubjectId: subjectId,
    initialMode: 'study',
    initialTopics,
    initialTopicsFailed,
  })
  const isExam = config.mode === 'exam'

  return (
    <div className="flex flex-col gap-stack lg:grid lg:grid-cols-(--layout-setup) lg:grid-rows-(--layout-setup-rows) lg:items-start lg:gap-x-section">
      <div className="lg:col-start-1 lg:row-start-1">
        <SettingsCard config={config} isExam={isExam} examAvailable={exam.available} />
      </div>

      <TopicTreeColumn
        topicTree={config.topicTree}
        subjectId={subjectId}
        filteredByTopic={config.filteredByTopic}
        filteredBySubtopic={config.filteredBySubtopic}
        hidden={isExam}
        showCode={false}
      />

      <div className="space-y-stack lg:col-start-1 lg:row-start-2 lg:sticky lg:top-section">
        {isExam && (
          <VfrRtExamPanel
            subjectId={subjectId}
            subjects={subjects}
            questionCount={exam.questionCount}
          />
        )}
        {!isExam && <VfrRtPracticeSections config={config} />}
        {!isExam && (
          <StartButton
            disabled={
              config.availableCount === 0 ||
              config.loading ||
              config.isPending ||
              config.authError ||
              config.countError
            }
            loading={config.loading}
            label="Start Practice"
            onClick={config.handleStart}
          />
        )}
      </div>
    </div>
  )
}
