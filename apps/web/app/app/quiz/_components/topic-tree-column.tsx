import type { useTopicTree } from '../_hooks/use-topic-tree'
import { TopicTree } from './topic-tree'
import { TopicsFailedColumn } from './topics-failed-column'

type TopicTreeColumnProps = {
  topicTree: ReturnType<typeof useTopicTree>
  subjectId: string
  filteredByTopic: Record<string, number> | null
  filteredBySubtopic: Record<string, number> | null
  hidden?: boolean
  showCode?: boolean
}

export function TopicTreeColumn({
  topicTree,
  subjectId,
  filteredByTopic,
  filteredBySubtopic,
  hidden,
  showCode,
}: Readonly<TopicTreeColumnProps>) {
  if (hidden) return null
  if (topicTree.topicsFailed)
    return (
      <TopicsFailedColumn
        onRetry={() => topicTree.retryTopics(subjectId)}
        pending={topicTree.isPending}
      />
    )
  if (topicTree.topics.length === 0) return null
  return (
    <div className="lg:col-start-2 lg:row-start-1 lg:row-span-2">
      <TopicTree
        topics={topicTree.topics}
        checkedTopics={topicTree.checkedTopics}
        checkedSubtopics={topicTree.checkedSubtopics}
        onToggleTopic={topicTree.toggleTopic}
        onToggleSubtopic={topicTree.toggleSubtopic}
        onSelectAll={topicTree.selectAll}
        totalQuestions={topicTree.totalQuestions}
        allSelected={topicTree.allSelected}
        filteredByTopic={filteredByTopic}
        filteredBySubtopic={filteredBySubtopic}
        showCode={showCode}
      />
    </div>
  )
}
