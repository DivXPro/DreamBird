import React, {useLayoutEffect, useRef} from 'react'

// The timeline keeps its scroll container when the selected clip changes.
// Reset it on mount only, so live edits and undo preserve the current section.
export function ClipSidebar({children}: {children: React.ReactNode}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const sidebar = ref.current?.closest('[data-sequence-editor-sidebar]')
    if (sidebar) sidebar.scrollTop = 0
  }, [])
  return (
    <div ref={ref} className="cs-strip-properties cs-strip-sidebar">
      {children}
    </div>
  )
}
