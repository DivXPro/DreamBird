// Wrap the production Worker only on this benchmark page. Time origins differ
// between a Window and a Worker. Transfer the original mesh buffers unchanged.
import '../../../../packages/workbench/src/scene/modeling/modeling.worker'
const now = () => performance.timeOrigin + performance.now()
const receive = self.onmessage
const send = self.postMessage.bind(self)
let started
self.onmessage = (event) => {
  started = now()
  return receive(event)
}
self.postMessage = (message, options) =>
  send({...message, started, finished: now()}, options)
