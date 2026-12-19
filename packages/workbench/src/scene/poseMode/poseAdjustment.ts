// Keep off-key edits on a driven character in project history. They are
// visible at the paused playhead, never interpolated or sampled by playback.
// Multiple positions can be adjusted independently before explicit keying.
export function adjustments(json?: string): Record<string, string> {
  if (!json) return {}
  try {
    const parsed = JSON.parse(json)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed
  } catch {
    // A malformed adjustment must not prevent evaluation of the animation.
  }
  return {}
}

export function readPoseAdjustment(
  json: string | undefined,
  position: number,
): string {
  const value = adjustments(json)[position]
  return typeof value === 'string' ? value : ''
}
