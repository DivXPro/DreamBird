import type {
  SequenceEditorTree_PrimitiveProp,
  SequenceEditorTree_PropWithChildren,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import {propertyTracks} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import {__private} from '@dreamerbird/core'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import {useT} from '@dreamerbird/workbench/i18n'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {TrackMenu} from './TrackMenu'
import pointerDeep from '@dreamerbird/utils/pointerDeep'
import React from 'react'
import AnyCompositeRow from './AnyCompositeRow'
import PrimitivePropRow from './PrimitivePropRow'
import {setCollapsedSheetItem} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/setCollapsedSheetObjectOrCompoundProp'
import {capturePropertyEdit} from '@dreamerbird/workbench/propEditors/propertyKeyframes'
import {
  useOutlineEditing,
  useProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'

const {iteratePropType, isPropConfigComposite} = __private.propTypeUtils

export const decideRowByPropType = (
  leaf: SequenceEditorTree_PropWithChildren | SequenceEditorTree_PrimitiveProp,
): React.ReactElement => {
  const key = 'prop' + leaf.pathToProp[leaf.pathToProp.length - 1]
  return leaf.shouldRender ? (
    leaf.type === 'propWithChildren' ? (
      <PropWithChildrenRow leaf={leaf} key={key} />
    ) : (
      <PrimitivePropRow leaf={leaf} key={key} />
    )
  ) : (
    <React.Fragment key={key} />
  )
}

const PropWithChildrenRow: React.FC<{
  leaf: SequenceEditorTree_PropWithChildren
}> = ({leaf}) => {
  const t = useT()
  const label = leaf.pathToProp[leaf.pathToProp.length - 1]
  const readOnly = useProjectReadOnly(leaf.sheetObject.address.projectId)
  useOutlineEditing(leaf.sheetObject.publicApi.address)
  const pointers = propertyTracks(leaf).map(
    (track) =>
      pointerDeep(leaf.sheetObject.propsP, track.pathToProp) as $IntentionalAny,
  )
  const sharedRemove =
    readOnly && !!capturePropertyEdit(leaf.sheetObject, pointers)
  const remove = () => {
    getWorkbench()!.transaction(({stateEditors}) => {
      for (const descendant of iteratePropType(leaf.propConf, [])) {
        if (isPropConfigComposite(descendant.conf)) continue
        const pathToProp = [...leaf.pathToProp, ...descendant.path]
        stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsStatic(
          {
            ...leaf.sheetObject.address,
            pathToProp,
            value: leaf.sheetObject.getValueByPointer(
              pointerDeep(
                leaf.sheetObject.propsP,
                pathToProp,
              ) as $IntentionalAny,
            ),
          },
        )
      }
    })
  }
  return (
    <AnyCompositeRow
      leaf={leaf}
      label={label}
      wrapHeader={(header) => (
        <TrackMenu
          property={leaf}
          projectId={leaf.sheetObject.address.projectId}
          label={String(label)}
          groups={[
            [
              {
                label: t('workspace.timeline.removeProp'),
                run: sharedRemove
                  ? () => {
                      void capturePropertyEdit(
                        leaf.sheetObject,
                        pointers,
                      )?.makeStatic()
                    }
                  : remove,
                shared: sharedRemove,
                destructive: true,
              },
            ],
          ]}
        >
          {header}
        </TrackMenu>
      )}
      isCollapsed={leaf.isCollapsed}
      toggleCollapsed={() =>
        setCollapsedSheetItem(!leaf.isCollapsed, {
          sheetAddress: leaf.sheetObject.address,
          sheetItemKey: leaf.sheetItemKey,
        })
      }
    >
      {leaf.children.map((propLeaf) => decideRowByPropType(propLeaf))}
    </AnyCompositeRow>
  )
}

export default PropWithChildrenRow
