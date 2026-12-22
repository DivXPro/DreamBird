import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import React from 'react'
import BaseItem from '@dreamerbird/workbench/panels/OutlinePanel/BaseItem'
import {useOutlineObjectMenu} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/useOutlineObjectMenu'
import {OutlineStructureEditor} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/OutlineStructureEditor'

import {useTreeRow} from './TreeRows'
import {
  Camera,
  Cube,
  Crosshair,
  Lightbulb,
  Path,
  Person,
  Shapes,
  Sphere,
  Cylinder,
  Parallelogram,
  Package,
} from '@phosphor-icons/react'

function objectIcon(object: SheetObject, primitive?: string) {
  if (primitive === 'sphere') return Sphere
  if (primitive === 'plane') return Parallelogram
  if (primitive === 'cylinder') return Cylinder
  if (primitive === 'box') return Cube
  const props = object.template.staticConfig.props
  if ('focalLength' in props || 'fov' in props) return Camera
  if ('intensity' in props) return Lightbulb
  if ('points' in props && 'progress' in props) return Path
  if ('modelingDocument' in props) return Shapes
  if ('defaultPose' in props && !props.defaultPose.hidden) return Person
  if ('parent' in props && !('animation' in props)) return Crosshair
  return 'animation' in props ? Package : Cube
}

export const ObjectItem: React.FC<{
  sheetObject: SheetObject
  depth: number
  overrideLabel?: string
  collapsed?: boolean
  setIsCollapsed?: (collapsed: boolean) => void
  children?: React.ReactNode
}> = ({sheetObject, depth, overrideLabel, ...branch}) => {
  const row = useTreeRow(sheetObject.sheet, [sheetObject])
  const Icon = objectIcon(sheetObject, row.primitive)
  const {
    targetRef,
    displayName,
    rename,
    sharedTarget,
    structureDraft,
    updateStructureDraft,
    dismissStructureDraft,
  } = useOutlineObjectMenu(sheetObject)

  return (
    <BaseItem
      {...branch}
      objectKey={sheetObject.address.objectKey}
      sharedTarget={sharedTarget}
      icon={<Icon size={15} />}
      hidden={row.hidden}
      rowProps={row.drag}
      select={row.select}
      labelDecoration={row.eye}
      label={displayName ?? overrideLabel ?? sheetObject.address.objectKey}
      depth={depth}
      headerRef={targetRef}
      selectionStatus={row.active ? 'selected' : 'not-selected'}
      rename={rename}
      rowEditor={
        structureDraft && (
          <OutlineStructureEditor
            draft={structureDraft}
            onChange={updateStructureDraft}
            onDismiss={dismissStructureDraft}
          />
        )
      }
    />
  )
}
