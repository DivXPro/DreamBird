// Load the real evaluator before mounting an offscreen observation host.
// Its first job still loads and validates the configured WASM.
import '../../../../packages/workbench/src/scene/modeling/modeling.worker'
self.postMessage('capture-ready')
