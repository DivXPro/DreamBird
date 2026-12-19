import {getOutlineEditing} from '@dreamerbird/workbench/projectUserEditing'
import {useI18n} from '@dreamerbird/workbench/i18n'
import type {PropTypeConfig_File} from '@dreamerbird/core/types/public'
import {Package, Trash} from '@dreamerbird/workbench/uiComponents/icons'
import React, {useEffect} from 'react'
import styled, {css} from 'styled-components'
import type {ISimplePropEditorReactProps} from './ISimplePropEditorReactProps'
import {useAssetInput} from './useAssetInput'

const Container = styled.div<{$empty: boolean}>`
  display: flex;
  align-items: center;
  height: 100%;
  gap: 4px;
`

const AddFile = styled.div`
  position: absolute;
  inset: -5px;
  // rotate 45deg
  transform: rotate(45deg);
  --checker-color: #ededed36;
  &:hover {
    --checker-color: #ededed77;
  }
  // checkerboard background with 4px squares
  background-image: linear-gradient(
      45deg,
      var(--checker-color) 25%,
      transparent 25%
    ),
    linear-gradient(-45deg, var(--checker-color) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, var(--checker-color) 75%),
    linear-gradient(-45deg, transparent 75%, var(--checker-color) 75%);
  background-size: 5px 5px;
`

const InputLabel = styled.label<{$empty: boolean}>`
  position: relative;
  cursor: default;
  box-sizing: border-box;

  height: 18px;
  aspect-ratio: 1;
  display: flex;
  justify-content: center;
  align-items: center;
  font-size: 16px;

  overflow: hidden;
  color: var(--theatre-text-secondary);
  &:hover {
    color: var(--theatre-text-primary);
  }

  border-radius: 99999px;
  border: 1px solid hwb(220deg 40% 52%);
  &:hover {
    border-color: var(--theatre-ui-border, hwb(220deg 45% 52%));
  }

  ${(props) => (props.$empty ? css`` : css``)}
`

// file input
const Input = styled.input.attrs({type: 'file'})`
  display: none;
`

const DeleteButton = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  outline: none;
  background: transparent;
  color: var(--theatre-ui-secondary, #a8a8a9);

  border: none;
  height: 100%;
  aspect-ratio: 1/1;

  opacity: 0;

  ${Container}:hover & {
    opacity: 0.8;
  }

  &:hover {
    opacity: 1;
    color: var(--theatre-text-primary);
  }
`

function FilePropEditor({
  editingTools,
  value,
  autoFocus,
  obj,
  readOnly: readOnlyProp,
}: ISimplePropEditorReactProps<PropTypeConfig_File>) {
  const [previewUrl, setPreviewUrl] = React.useState<string>()
  const readOnly = readOnlyProp ?? editingTools.readOnly ?? false

  useEffect(() => {
    if (value) {
      setPreviewUrl(editingTools.getAssetUrl(value))
    } else {
      setPreviewUrl(undefined)
    }
  }, [value])

  const upload = useAssetInput(
    editingTools.sharedProperty ? undefined : obj?.address.projectId,
    readOnly,
    editingTools.createAsset,
    (id) => editingTools.permanentlySetValue({type: 'file', id}),
  )

  const empty = !value?.id
  const zh = useI18n().language.startsWith('zh')
  const canUpload =
    !editingTools.sharedProperty ||
    (obj && getOutlineEditing(obj.address.projectId)?.canUploadFile)
  const label = zh ? '已登记文件 ID' : 'Registered file ID'

  return (
    <Container $empty={empty}>
      {editingTools.sharedProperty && (
        <form
          style={{minWidth: 0, flex: 1}}
          key={value?.id ?? ''}
          onSubmit={(event) => {
            event.preventDefault()
            if (readOnly) return
            const id = String(
              new FormData(event.currentTarget).get('assetId') ?? '',
            ).trim()
            if (id !== value?.id)
              editingTools.permanentlySetValue({type: 'file', id})
          }}
        >
          <input
            className="cs-ui-input"
            style={{width: '100%'}}
            name="assetId"
            readOnly={readOnly}
            aria-label={label}
            placeholder={label}
            defaultValue={value?.id ?? ''}
          />
        </form>
      )}
      {canUpload && (
        <InputLabel
          $empty={empty}
          title={
            empty ? 'Upload file' : `"${value.id}" (Click to upload new file)`
          }
        >
          <Input type="file" {...upload} autoFocus={autoFocus} />
          {previewUrl ? <Package /> : <AddFile />}
        </InputLabel>
      )}

      {!readOnly && !empty && (
        <DeleteButton
          title="Delete file"
          onClick={() => {
            if (readOnly) return
            editingTools.permanentlySetValue({type: 'file', id: undefined})
          }}
        >
          <Trash />
        </DeleteButton>
      )}
    </Container>
  )
}

export default FilePropEditor
