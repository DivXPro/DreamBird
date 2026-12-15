import React from 'react'
import {Button as Primitive} from '@base-ui/react/button'

// The host can also render before the Workbench stylesheet is mounted.
export function Button(props: Primitive.Props) {
  return <Primitive data-slot="button" className="pg-button" {...props} />
}
