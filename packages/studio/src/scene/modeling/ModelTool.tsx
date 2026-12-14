import React from 'react'
import {ProfileDraw} from './ProfileDraw'
import {SurfaceTools} from './SurfaceTools'
import {OperationEdit} from './OperationEdit'
import type {GroupTool} from './operators'
import type {Viewport} from './DirectEdit'
import type {SolidController} from './commands'
import type {FaceSelection} from './selection'
import type {Operation} from './recipes'

export type ModelToolRequest = {
  group: GroupTool
  edit?: Operation & {id: string}
  initialOp?: string
}

export function ModelTool({
  request,
  faces,
  ...props
}: {
  request: ModelToolRequest
  viewport: Viewport
  controller: SolidController
  faces: FaceSelection
  close: () => void
}) {
  if (request.group === 'profile')
    return <ProfileDraw editId={request.edit?.id} {...props} />
  if (request.group === 'surface')
    return <SurfaceTools faces={faces} {...props} />
  return (
    <OperationEdit
      {...props}
      group={request.group}
      edit={request.edit}
      initialOp={request.initialOp}
    />
  )
}
