import * as React from 'react'
import type {PerspectiveCamera as PerspectiveCameraImpl, Object3D} from 'three'
import {useFrame, useThree} from '@react-three/fiber'
import type {ThreeElements} from '@react-three/fiber'
import {mergeRefs} from 'react-merge-refs'
import {editable} from '../index'
import type {EditableProps} from '../main/editable'
import {Vector3} from 'three'
import {editorStore} from '../main/store'
import type {MutableRefObject} from 'react'

export type PerspectiveCameraProps = Omit<
  ThreeElements['perspectiveCamera'],
  'lookAt'
> & {
  lookAt?:
    | [number, number, number]
    | Vector3
    | MutableRefObject<Object3D | null | undefined>
    | ((camera: PerspectiveCameraImpl) => boolean)
  makeDefault?: boolean
  manual?: boolean
  children?: React.ReactNode
}

export const PerspectiveCamera: React.ForwardRefExoticComponent<
  React.PropsWithoutRef<EditableProps<PerspectiveCameraProps>> &
    React.RefAttributes<unknown>
> = editable(
  React.forwardRef(
    ({makeDefault, lookAt, ...props}: PerspectiveCameraProps, ref) => {
      const set = useThree(({set}) => set)
      const camera = useThree(({camera}) => camera)
      const size = useThree(({size}) => size)
      const cameraRef = React.useRef<PerspectiveCameraImpl>(null!)

      React.useLayoutEffect(() => {
        if (!props.manual) {
          cameraRef.current.aspect = size.width / size.height
        }
      }, [size, props])

      React.useLayoutEffect(() => {
        cameraRef.current.updateProjectionMatrix()
      })

      React.useLayoutEffect(() => {
        if (makeDefault) {
          const oldCam = camera
          set(() => ({camera: cameraRef.current!}))
          return () => set(() => ({camera: oldCam}))
        }
        // The camera should not be part of the dependency list because this components camera is a stable reference
        // that must exchange the default, and clean up after itself on unmount.
      }, [cameraRef, makeDefault, set])

      useFrame(() => {
        const camera = cameraRef.current
        if (lookAt && camera) {
          if (typeof lookAt === 'function') {
            if (!lookAt(camera)) return
          } else {
            camera.lookAt(
              Array.isArray(lookAt)
                ? new Vector3(...lookAt)
                : (lookAt as MutableRefObject<Object3D>).current
                  ? (lookAt as MutableRefObject<Object3D>).current.position
                  : (lookAt as Vector3),
            )
          }

          // how could we make it possible for users to do something like this too?
          const snapshot = editorStore.getState().editablesSnapshot
          if (snapshot) {
            // 快照之后动态挂载的 editable 不在快照里,没有代理可同步,跳过
            snapshot[camera.userData.__storeKey]?.proxyObject?.rotation.copy(
              camera.rotation,
            )
          }
        }
      })

      return <perspectiveCamera ref={mergeRefs([cameraRef, ref])} {...props} />
    },
  ),
  'perspectiveCamera',
)
