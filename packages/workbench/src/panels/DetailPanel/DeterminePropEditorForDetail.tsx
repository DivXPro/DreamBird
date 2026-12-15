import React from 'react'
import type {Pointer} from '@dreamerbird/dataverse'
import type {
  PropTypeConfig,
  PropTypeConfig_AllSimples,
} from '@dreamerbird/core/types/public'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import {simplePropEditorByPropType} from '@dreamerbird/workbench/propEditors/simpleEditors/simplePropEditorByPropType'
import {getCustomPropEditor} from '@dreamerbird/workbench/propEditors/customPropEditors'
import type {PropConfigForType} from '@dreamerbird/workbench/propEditors/utils/PropConfigForType'
import type {ISimplePropEditorReactProps} from '@dreamerbird/workbench/propEditors/simpleEditors/ISimplePropEditorReactProps'
import DetailCompoundPropEditor from './DeterminePropEditorForDetail/DetailCompoundPropEditor'
import DetailSimplePropEditor from './DeterminePropEditorForDetail/DetailSimplePropEditor'

/**
 * Given a propConfig, this function gives the corresponding prop editor for
 * use in the details panel. {@link DeterminePropEditorForKeyframe} does the
 * same thing for the dope sheet inline prop editor on a keyframe. The details
 * panel shows aggregate keyframe navigation for property groups.
 *
 * @param p - propConfig object for any type of prop.
 */
const DeterminePropEditorForDetail: React.FC<
  IDeterminePropEditorForDetailProps<PropTypeConfig['type']>
> = ({propConfig, visualIndentation, pointerToProp, obj, vectorLabel}) => {
  // 配置为 hidden 的属性不在属性面板出现(纯数据底账,只走 API/视口工具,
  // 比如运镜路径的控制点名单);时间轴等其他界面不受这个标记影响
  if (propConfig.hidden) return <></>
  if (propConfig.type === 'compound') {
    return (
      <DetailCompoundPropEditor
        obj={obj}
        visualIndentation={visualIndentation}
        pointerToProp={pointerToProp}
        propConfig={propConfig}
      />
    )
  } else if (propConfig.type === 'enum') {
    // notice: enums are not implemented, yet.
    return <></>
  } else {
    // 配置声明了 editor 且宿主已注册 → 用宿主编辑器渲染值区域;属性行
    // 外壳(属性名/右键菜单)不变。未注册(宿主未启动/已卸载)
    // 静默回落内置编辑器,数据不受影响
    const PropEditor =
      getCustomPropEditor(propConfig.editor) ??
      simplePropEditorByPropType[propConfig.type]

    return (
      <DetailSimplePropEditor
        SimpleEditorComponent={
          PropEditor as React.FC<
            ISimplePropEditorReactProps<PropTypeConfig_AllSimples>
          >
        }
        obj={obj}
        visualIndentation={visualIndentation}
        pointerToProp={pointerToProp}
        propConfig={propConfig}
        vectorLabel={vectorLabel}
      />
    )
  }
}

export default DeterminePropEditorForDetail

type IDeterminePropEditorForDetailProps<K extends PropTypeConfig['type']> =
  IDetailEditablePropertyProps<K> & {
    visualIndentation: number
    vectorLabel?: string
  }
type IDetailEditablePropertyProps<K extends PropTypeConfig['type']> = {
  obj: SheetObject
  pointerToProp: Pointer<PropConfigForType<K>['valueType']>
  propConfig: PropConfigForType<K>
}
