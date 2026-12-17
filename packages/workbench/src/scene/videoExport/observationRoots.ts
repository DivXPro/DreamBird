import type {Object3D} from 'three'

// Only trusted placement roots can identify a model. Imported GLTF extras
// are user-controlled, and editable groups replace userData on render.
export const observationRoots = new WeakMap<Object3D, string>()
