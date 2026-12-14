import ReactDOM from 'react-dom/client'
import theatre from '@dreamerbird/core'
import {startStudio} from '@dreamerbird/studio/animation'
import extension from '@dreamerbird/r3f/dist/extension'
import App from './App/App'

if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined') {
  void startStudio({usePersistentStorage: false})
    .then(() => theatre.getStudio())
    .then((studio) => {
      studio.extend(extension)
    })
}

const container = document.getElementById('root')
const root = ReactDOM.createRoot(container)
root.render(<App />)
