import { getExamConfigData } from '../queries'
import { getVfrRtConfigView } from '../vfr-rt-queries'
import { ExamConfigPageShell } from './exam-config-page-shell'

export async function ExamConfigContent() {
  const subjects = await getExamConfigData()
  const vfrRt = await getVfrRtConfigView(subjects)
  return <ExamConfigPageShell subjects={subjects} vfrRt={vfrRt} />
}
