import React from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {useInteractionSnapshot} from './interaction'

/**
 * Selection and preview share the second row. A preview stays in its panel
 * so that scrubbing, keyboard focus and popovers have the same owner.
 */
export function ContextBar({
  row,
  label,
  ...props
}: React.ComponentPropsWithRef<'div'> & {
  row: 'main' | 'selection' | 'preview'
  label: string
}) {
  const {mode, tool, selectionCount} = useInteractionSnapshot()
  const context =
    mode === 'object' ? (selectionCount ? 'selection' : 'idle') : mode
  return (
    <div
      {...props}
      className={row === 'main' ? 'cs-toolbar-bar' : 'cs-context-bar'}
      data-selection-bar={row === 'selection' ? '' : undefined}
      data-context={context}
      data-context-tool={tool ?? undefined}
      role="toolbar"
      aria-label={label}
    />
  )
}

export const transformActions = [
  {id: 'transform.move', mode: 'translate', key: 'G'},
  {id: 'transform.rotate', mode: 'rotate', key: 'R'},
  {id: 'transform.scale', mode: 'scale', key: 'S'},
] as const

// Only describe available commands. Previews, transforms and placement supply
// their own live measurements or instructions in the same viewport footer.
export function ContextStatus({unkeyedPose}: {unkeyedPose?: boolean}) {
  const t = useT()
  const {mode, tool, busy, selectionCount, operators} = useInteractionSnapshot()
  if (busy && tool !== 'path.draw' && tool !== 'animation.mask.pick')
    return null
  const hint = () => {
    if (tool === 'animation.mask.pick')
      return t('pg.strips.pickMask') + ' · Esc'
    switch (mode) {
      case 'pose':
        return unkeyedPose
          ? t('pg.pose.unkeyed') + ' · ' + t('pg.posebar.esc')
          : t('pg.posebar.esc')
      case 'path':
        return tool === 'path.draw'
          ? t('pg.pathEdit.draw') + ' · Enter ' + t('pg.pathEdit.finish')
          : t('pg.menu.exitEditPath')
      case 'camera':
        return t('pg.toolbar.cameraView.hide')
      case 'mesh':
        return t('pg.modeling.multi') + ' · Tab ' + t('pg.modeling.objectMode')
      case 'object':
        if (!selectionCount) return t('pg.viewport.idle')
        if (unkeyedPose) return t('pg.pose.unkeyed')
        return [
          t('pg.viewport.selected', {count: selectionCount}),
          ...transformActions
            .filter(({id}) => operators.includes(id))
            .map(({key, mode}) => key + ' ' + t('pg.gizmo.' + mode)),
        ].join(' · ')
      default:
        return null
    }
  }
  const message = hint()
  return message ? (
    <div className="cs-context-status" role="status" data-mode={mode}>
      {message}
    </div>
  ) : null
}
