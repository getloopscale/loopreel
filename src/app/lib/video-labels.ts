import type { ApprovalGate, VideoKind, VideoStatus } from '../../shared/video'

export const KIND_LABEL: Record<VideoKind, string> = {
  demo: 'Demo',
  launch: 'Launch film',
  tutorial: 'Tutorial',
  short: 'Short',
  carousel: 'Carousel',
}

export const GATE_LABEL: Record<ApprovalGate, string> = {
  'approve-brief': 'Brief',
  'approve-script': 'Script',
  'approve-storyboard': 'Storyboard',
  'approve-film': 'Film',
}

/** What a video's state reads as in one line, and how loud its badge is. */
export function stateLabel(state: VideoStatus): {
  text: string
  tone: 'default' | 'success' | 'warning' | 'destructive' | 'accent'
} {
  switch (state.status) {
    case 'not_started':
      return { text: 'Queued', tone: 'default' }
    case 'working':
      return { text: 'Working', tone: 'accent' }
    case 'waiting':
      return { text: `Review the ${GATE_LABEL[state.gate].toLowerCase()}`, tone: 'warning' }
    case 'failed':
      return { text: 'Failed', tone: 'destructive' }
    case 'approved':
      return { text: 'Delivered', tone: 'success' }
    case 'rejected':
      return { text: 'Rejected', tone: 'default' }
  }
}
