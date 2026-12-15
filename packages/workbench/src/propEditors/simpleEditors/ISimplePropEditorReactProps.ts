import type {IBasePropType} from '@dreamerbird/core/types/public'
import type {IEditingTools} from '@dreamerbird/workbench/propEditors/utils/IEditingTools'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'

/** Helper for defining consistent prop editor components */
export type ISimplePropEditorReactProps<
  TPropTypeConfig extends IBasePropType<string, any>,
> = {
  propConfig: TPropTypeConfig
  editingTools: IEditingTools<TPropTypeConfig['valueType']>
  value: TPropTypeConfig['valueType']
  autoFocus?: boolean
  ariaLabel?: string
  readOnly?: boolean
  /**
   * 正在编辑的对象(自定义编辑器用:按对象定位外部数据,如模型骨架族)。
   * 面板渲染时传入,此处保持可选以兼容既有自定义组件。
   */
  obj?: SheetObject
}
