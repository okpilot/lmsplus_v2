'use client'

import { useEffect, useState } from 'react'
import type { QuestionTab } from '../../_components/question-tabs'
import { type QuestionComments, useComments } from './use-comments'

export function useQuizActiveTab(
  currentIndex: number,
  questionId: string,
): {
  activeTab: QuestionTab
  setActiveTab: (tab: QuestionTab) => void
  comments: QuestionComments
} {
  const [activeTab, setTab] = useState<QuestionTab>('question')
  const { load, ...comments } = useComments(questionId)
  // Reset tab on question navigation — not data fetching
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional trigger on index change
  useEffect(() => {
    setTab('question')
  }, [currentIndex])
  // Every tab change (mobile tabs, header tabs, keyboard) goes through here: the read starts
  // when the comments tab opens, never in an effect or in render.
  const setActiveTab = (tab: QuestionTab) => {
    if (tab === 'comments' && activeTab !== 'comments') load()
    setTab(tab)
  }
  return { activeTab, setActiveTab, comments }
}
