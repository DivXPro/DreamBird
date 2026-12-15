import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import theatre from '@dreamerbird/core'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import extension from '@dreamerbird/r3f/dist/extension'

void startWorkbench({usePersistentStorage: false})
  .then(() => theatre.getWorkbench())
  .then((studio) => studio.extend(extension))

ReactDOM.createRoot(document.getElementById('root')!).render(<App />)
