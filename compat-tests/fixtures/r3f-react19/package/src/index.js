import ReactDOM from 'react-dom/client'
import theatre from '@dreamerbird/core'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import extension from '@dreamerbird/r3f/dist/extension'
import App from './App/App'

if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined') {
  void startWorkbench({usePersistentStorage: false})
    .then(() => theatre.getWorkbench())
    .then((studio) => {
      studio.extend(extension)
    })
}

const container = document.getElementById('root')
const root = ReactDOM.createRoot(container)
root.render(<App />)
