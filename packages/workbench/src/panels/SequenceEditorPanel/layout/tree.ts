import type {
  PropTypeConfig,
  PropTypeConfig_AllSimples,
  PropTypeConfig_Compound,
  UnknownValidCompoundProps,
} from '@dreamerbird/core/types/public'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type {IPropPathToTrackIdTree} from '@dreamerbird/core/sheetObjects/SheetObjectTemplate'
import type Sheet from '@dreamerbird/core/sheets/Sheet'
import type {PathToProp} from '@dreamerbird/utils/pathToProp'
import type {StudioSheetItemKey} from '@dreamerbird/core/types/private'
import {createStudioSheetItemKey} from '@dreamerbird/workbench/utils/createStudioSheetItemKey'
import type {$FixMe, $IntentionalAny} from '@dreamerbird/core/types/public'
import {prism, val, pointerToPrism} from '@dreamerbird/dataverse'
import logger from '@dreamerbird/utils/logger'
import {titleBarHeight} from '@dreamerbird/workbench/panels/BasePanel/common'
import {timelineView} from '@dreamerbird/workbench/panels/SequenceEditorPanel/timelineView'
import type {Studio} from '@dreamerbird/workbench/Studio'
import type {SequenceTrackId} from '@dreamerbird/core/types/public'
import {
  additionalRowProvidesTimelineContent,
  getAdditionalSequenceRows,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/additionalRows'
import type {AdditionalSequenceRow} from '@dreamerbird/workbench/panels/SequenceEditorPanel/additionalRows'

/**
 * Base "view model" for each row with common
 * required information such as row heights & depth.
 */
export type SequenceEditorTree_Row<TypeName extends string> = {
  /** type of this row, e.g. `"sheet"` or `"sheetObject"` */
  type: TypeName
  /** Height of just the row in pixels */
  nodeHeight: number
  /** Height of the row + height with children in pixels */
  heightIncludingChildren: number

  /** Visual indentation */
  depth: number
  /** A convenient studio sheet localized identifier for managing presence and ephemeral visual effects. */
  sheetItemKey: StudioSheetItemKey
  /**
   * This is a part of the tree, but it is not rendered at all,
   * and it doesn't contribute to height.
   *
   * In the future, if we have a filtering mechanism like "show only position props",
   * this would not be the place to make false, that node should just not be included
   * in the tree at all, so it doesn't affect aggregate keyframes.
   */
  shouldRender: boolean
  /**
   * Distance in pixels from the top of this row to the row container's top
   * This can be used to help figure out what's being box selected (marquee).
   */
  top: number
  /** Row number (e.g. for correctly styling even / odd alternating styles) */
  n: number
}

export type SequenceEditorTree = SequenceEditorTree_Sheet

export type SequenceEditorTree_Sheet = SequenceEditorTree_Row<'sheet'> & {
  sheet: Sheet
  isCollapsed: boolean
  children: SequenceEditorTree_SheetObject[]
}

export type SequenceEditorTree_SheetObject =
  SequenceEditorTree_Row<'sheetObject'> & {
    isCollapsed: boolean
    sheetObject: SheetObject
    children: Array<
      SequenceEditorTree_PropWithChildren | SequenceEditorTree_PrimitiveProp
    >
    additionalRows: Array<
      SequenceEditorTree_Row<'additional'> & {content: AdditionalSequenceRow}
    >
  }

export type SequenceEditorTree_PropWithChildren =
  SequenceEditorTree_Row<'propWithChildren'> & {
    isCollapsed: boolean
    sheetObject: SheetObject
    propConf: PropTypeConfig_Compound<UnknownValidCompoundProps>
    pathToProp: PathToProp
    children: Array<
      SequenceEditorTree_PropWithChildren | SequenceEditorTree_PrimitiveProp
    >
    trackMapping: IPropPathToTrackIdTree
  }

export type SequenceEditorTree_PrimitiveProp =
  SequenceEditorTree_Row<'primitiveProp'> & {
    sheetObject: SheetObject
    pathToProp: PathToProp
    trackId: SequenceTrackId
    propConf: PropTypeConfig_AllSimples
  }

export type SequenceEditorTree_AllRowTypes =
  | SequenceEditorTree_Sheet
  | SequenceEditorTree_SheetObject
  | SequenceEditorTree_PropWithChildren
  | SequenceEditorTree_PrimitiveProp

const HEIGHT_OF_ANY_TITLE = 32

export function propertyTracks(
  row: SequenceEditorTree_AllRowTypes,
): SequenceEditorTree_PrimitiveProp[] {
  if (row.type === 'primitiveProp') return [row]
  return row.children.flatMap(propertyTracks)
}

/**
 * Must run inside prism()
 */
export const calculateSequenceEditorTree = (
  sheet: Sheet,
  studio: Studio,
): SequenceEditorTree => {
  prism.ensurePrism()
  const rootShouldRender = true
  const view = timelineView(sheet).pointer
  const onlySelected = val(view.onlySelected)
  const keyframesOnly = val(view.keyframesOnly)
  let topSoFar = titleBarHeight + (rootShouldRender ? HEIGHT_OF_ANY_TITLE : 0)
  let nSoFar = 0

  const collapsableItemSetP =
    studio.atomP.ahistoric.projects.stateByProjectId[sheet.address.projectId]
      .stateBySheetId[sheet.address.sheetId].sequence.collapsableItems

  const isCollapsedP =
    collapsableItemSetP.byId[createStudioSheetItemKey.forSheet()].isCollapsed
  const isCollapsed = pointerToPrism(isCollapsedP).getValue() ?? false

  // 没有时间轴数据的对象默认不出现在左栏。当前选中的对象例外：它的
  // 行头操作（例如「＋ 动作轨」）是新建轨道、让对象进入时间轴的入口。
  const selectedObjectKeys = new Set(
    (val(studio.atomP.historic.panels.outlinePanel.selection) ?? [])
      .filter((item) => item.type === 'SheetObject')
      .map((item) => `${item.projectId}/${item.sheetId}/${item.objectKey}`),
  )

  const tree: SequenceEditorTree = {
    type: 'sheet',
    isCollapsed,
    sheet,
    children: [],
    sheetItemKey: createStudioSheetItemKey.forSheet(),
    shouldRender: rootShouldRender,
    top: titleBarHeight,
    depth: 0,
    n: nSoFar,
    nodeHeight: rootShouldRender ? HEIGHT_OF_ANY_TITLE : 0,
    heightIncludingChildren: -1, // calculated below
  }

  if (rootShouldRender) {
    nSoFar += 1
  }

  for (const sheetObject of Object.values(val(sheet.objectsP))) {
    // hideFromOutline 的对象(注册表等纯数据对象)在时间轴同样不出现
    if (sheetObject && !sheetObject.template.hideFromOutline) {
      addObject(
        sheetObject,
        tree.children,
        tree.depth + 1,
        rootShouldRender && !isCollapsed,
      )
    }
  }
  tree.heightIncludingChildren = topSoFar - tree.top

  function addObject(
    sheetObject: SheetObject,
    arrayOfChildren: Array<SequenceEditorTree_SheetObject>,
    level: number,
    shouldRender: boolean,
  ) {
    const trackSetups = val(
      sheetObject.template.getMapOfValidSequenceTracks_forStudio(),
    )
    const objectConfig = val(sheetObject.template.configPointer)

    const additionalRows = keyframesOnly
      ? []
      : getAdditionalSequenceRows(sheetObject.publicApi)
    const hasPropTracks = Object.keys(trackSetups).length > 0
    const hasAdditionalTracks = additionalRows.some(
      additionalRowProvidesTimelineContent,
    )
    const isSelected = selectedObjectKeys.has(
      `${sheetObject.address.projectId}/${sheetObject.address.sheetId}/${sheetObject.address.objectKey}`,
    )
    if (onlySelected && !isSelected) return
    const canAddFromRow = additionalRows.some((row) =>
      Boolean(row.renderObjectHeader),
    )
    if (
      !hasPropTracks &&
      !hasAdditionalTracks &&
      !(isSelected && canAddFromRow)
    )
      return

    const isCollapsedP =
      collapsableItemSetP.byId[
        createStudioSheetItemKey.forSheetObject(sheetObject)
      ].isCollapsed
    const isCollapsed = pointerToPrism(isCollapsedP).getValue() ?? false

    const row: SequenceEditorTree_SheetObject = {
      type: 'sheetObject',
      isCollapsed,
      sheetItemKey: createStudioSheetItemKey.forSheetObject(sheetObject),
      shouldRender,
      top: topSoFar,
      children: [],
      additionalRows: [],
      depth: level,
      n: nSoFar,
      sheetObject: sheetObject,
      nodeHeight: shouldRender ? HEIGHT_OF_ANY_TITLE : 0,
      heightIncludingChildren: -1, // calculated below
    }
    arrayOfChildren.push(row)

    if (shouldRender) {
      nSoFar += 1
      // As we add rows to the tree, top to bottom, we accumulate the pixel
      // distance to the top of the tree from the bottom of the current row:
      topSoFar += row.nodeHeight
    }

    addProps(
      sheetObject,
      trackSetups,
      [],
      objectConfig,
      row.children,
      level + 1,
      shouldRender && !isCollapsed,
    )

    const visible = shouldRender && !isCollapsed
    for (const additional of additionalRows) {
      const rowIsVisible = visible && (additional.isHeaderVisible?.() ?? true)
      const height = rowIsVisible ? HEIGHT_OF_ANY_TITLE : 0
      row.additionalRows.push({
        type: 'additional',
        content: additional,
        sheetItemKey: createStudioSheetItemKey.forSheetObjectProp(sheetObject, [
          additional.id,
        ]),
        shouldRender: rowIsVisible,
        top: topSoFar,
        depth: level + 1,
        n: nSoFar,
        nodeHeight: height,
        heightIncludingChildren: height,
      })
      if (visible) {
        nSoFar += 1
        topSoFar += height
      }
    }
    row.heightIncludingChildren = topSoFar - row.top
  }

  function addProps(
    sheetObject: SheetObject,
    trackSetups: IPropPathToTrackIdTree,
    pathSoFar: PathToProp,
    parentPropConfig: PropTypeConfig_Compound<$IntentionalAny>,
    arrayOfChildren: Array<
      SequenceEditorTree_PrimitiveProp | SequenceEditorTree_PropWithChildren
    >,
    level: number,
    shouldRender: boolean,
  ) {
    for (const [propKey, setupOrSetups] of Object.entries(trackSetups)) {
      const propConfig = parentPropConfig.props[propKey]
      addProp(
        sheetObject,
        setupOrSetups!,
        [...pathSoFar, propKey],
        propConfig,
        arrayOfChildren,
        level,
        shouldRender,
      )
    }
  }

  function addProp(
    sheetObject: SheetObject,
    trackIdOrMapping: SequenceTrackId | IPropPathToTrackIdTree,
    pathToProp: PathToProp,
    conf: PropTypeConfig,
    arrayOfChildren: Array<
      SequenceEditorTree_PrimitiveProp | SequenceEditorTree_PropWithChildren
    >,
    level: number,
    shouldRender: boolean,
  ) {
    if (conf.type === 'compound') {
      const trackMapping =
        trackIdOrMapping as $IntentionalAny as IPropPathToTrackIdTree
      addProp_compound(
        sheetObject,
        trackMapping,
        conf,
        pathToProp,
        conf,
        arrayOfChildren,
        level,
        shouldRender,
      )
    } else if (conf.type === 'enum') {
      logger.warn('Prop type enum is not yet supported in the sequence editor')
    } else {
      const trackId = trackIdOrMapping as $IntentionalAny as SequenceTrackId

      addProp_primitive(
        sheetObject,
        trackId,
        pathToProp,
        conf,
        arrayOfChildren,
        level,
        shouldRender,
      )
    }
  }

  function addProp_compound(
    sheetObject: SheetObject,
    trackMapping: IPropPathToTrackIdTree,
    propConf: PropTypeConfig_Compound<UnknownValidCompoundProps>,
    pathToProp: PathToProp,
    conf: PropTypeConfig_Compound<$FixMe>,
    arrayOfChildren: Array<
      SequenceEditorTree_PrimitiveProp | SequenceEditorTree_PropWithChildren
    >,
    level: number,
    shouldRender: boolean,
  ) {
    const isCollapsedP =
      collapsableItemSetP.byId[
        createStudioSheetItemKey.forSheetObjectProp(sheetObject, pathToProp)
      ].isCollapsed
    const isCollapsed = pointerToPrism(isCollapsedP).getValue() ?? false

    const row: SequenceEditorTree_PropWithChildren = {
      type: 'propWithChildren',
      isCollapsed,
      propConf,
      pathToProp,
      sheetItemKey: createStudioSheetItemKey.forSheetObjectProp(
        sheetObject,
        pathToProp,
      ),
      sheetObject: sheetObject,
      shouldRender,
      top: topSoFar,
      children: [],
      nodeHeight: shouldRender ? HEIGHT_OF_ANY_TITLE : 0,
      heightIncludingChildren: -1,
      depth: level,
      trackMapping,
      n: nSoFar,
    }
    arrayOfChildren.push(row)

    if (shouldRender) {
      topSoFar += row.nodeHeight
      nSoFar += 1
    }

    addProps(
      sheetObject,
      trackMapping,
      pathToProp,
      conf,
      row.children,
      level + 1,
      // collapsed shouldn't render child props
      shouldRender && !isCollapsed,
    )
    // }
    row.heightIncludingChildren = topSoFar - row.top
  }

  function addProp_primitive(
    sheetObject: SheetObject,
    trackId: SequenceTrackId,
    pathToProp: PathToProp,
    propConf: PropTypeConfig_AllSimples,
    arrayOfChildren: Array<
      SequenceEditorTree_PrimitiveProp | SequenceEditorTree_PropWithChildren
    >,
    level: number,
    shouldRender: boolean,
  ) {
    const row: SequenceEditorTree_PrimitiveProp = {
      type: 'primitiveProp',
      propConf: propConf,
      depth: level,
      sheetItemKey: createStudioSheetItemKey.forSheetObjectProp(
        sheetObject,
        pathToProp,
      ),
      sheetObject: sheetObject,
      pathToProp,
      shouldRender,
      top: topSoFar,
      nodeHeight: shouldRender ? HEIGHT_OF_ANY_TITLE : 0,
      heightIncludingChildren: shouldRender ? HEIGHT_OF_ANY_TITLE : 0,
      trackId,
      n: nSoFar,
    }
    arrayOfChildren.push(row)
    nSoFar += 1
    topSoFar += row.nodeHeight
  }

  return tree
}
