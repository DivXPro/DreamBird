/**
 * 画布右键菜单的统一出口：studio ContextMenu 的薄封装。
 * 样式/定位/点外关闭/Esc 关闭全部交给 studio 实现，
 * 这里只把"光标位置 + 菜单项 + 关闭回调"对齐过去。
 */
import React from 'react'
import {ContextMenu, type ContextMenuItem} from '@dreamerbird/studio/runtime'
import type {OutlineMenuItem} from '@dreamerbird/core'

export function CanvasContextMenu({
  position,
  items,
  extensionItems = [],
  onClose,
}: {
  position: {x: number; y: number}
  items: ContextMenuItem[]
  extensionItems?: readonly Omit<OutlineMenuItem, 'role'>[]
  onClose: () => void
}) {
  return (
    <ContextMenu
      items={
        extensionItems.length
          ? [
              ...items,
              {type: 'separator'},
              ...extensionItems.map(({label, enabled, onSelect}) => ({
                type: 'normal' as const,
                label,
                enabled,
                callback: onSelect,
              })),
            ]
          : items
      }
      clickPoint={{clientX: position.x, clientY: position.y}}
      onRequestClose={onClose}
    />
  )
}
