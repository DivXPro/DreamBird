import {getOutlineEditing} from '@dreamerbird/workbench/projectUserEditing'
import type {PropTypeConfig_Image} from '@dreamerbird/core/types/public'
import {Trash} from '@dreamerbird/workbench/uiComponents/icons'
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

const AddImage = styled.div`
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

const Preview = styled.img`
  position: absolute;
  inset: 0;
  height: 100%;
  aspect-ratio: 1;

  object-fit: cover;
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

function ImagePropEditor({
  editingTools,
  value,
  autoFocus,
  obj,
  readOnly: readOnlyProp,
}: ISimplePropEditorReactProps<PropTypeConfig_Image>) {
  const [previewUrl, setPreviewUrl] = React.useState<string>()
  const readOnly = readOnlyProp ?? editingTools.readOnly ?? false

  useEffect(() => {
    const read =
      obj &&
      editingTools.sharedProperty &&
      getOutlineEditing(obj.address.projectId)?.readPropertyImage
    if (read && value?.id) {
      let closed = false
      let url: string | undefined
      setPreviewUrl(undefined)
      void read(value.id)
        .then((blob) => {
          if (!closed) setPreviewUrl((url = URL.createObjectURL(blob)))
        })
        .catch(() => {})
      return () => {
        closed = true
        if (url) URL.revokeObjectURL(url)
      }
    }
    if (value) {
      setPreviewUrl(editingTools.getAssetUrl(value))
    } else {
      setPreviewUrl(undefined)
    }
  }, [value, obj, editingTools.sharedProperty])

  const upload = useAssetInput(
    editingTools.sharedProperty ? undefined : obj?.address.projectId,
    readOnly,
    editingTools.createAsset,
    (id) => editingTools.permanentlySetValue({type: 'image', id}),
  )

  const empty = !value?.id

  return (
    <Container $empty={empty}>
      <InputLabel
        $empty={empty}
        title={
          empty ? 'Upload image' : `"${value.id}" (Click to upload new image)`
        }
      >
        <Input
          type="file"
          {...upload}
          accept="image/*,.hdr"
          autoFocus={autoFocus}
        />
        {previewUrl ? <Preview src={previewUrl} /> : <AddImage />}
      </InputLabel>

      {!readOnly && !empty && (
        <DeleteButton
          title="Delete image"
          onClick={() => {
            editingTools.permanentlySetValue({type: 'image', id: undefined})
          }}
        >
          <Trash />
        </DeleteButton>
      )}
    </Container>
  )
}

export default ImagePropEditor
