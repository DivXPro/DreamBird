import ReactDOM from 'react-dom/client'
import './index.css'
import reportWebVitals from './reportWebVitals'
import theatre from '@dreamerbird/core'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import extension from '@dreamerbird/r3f/dist/extension'
import React from 'react'
import App from './App'

if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined') {
  void startWorkbench({usePersistentStorage: false})
    .then(() => theatre.getWorkbench())
    .then((studio) => {
      studio.extend(extension)
    })
}

const container = document.getElementById('root')
const root = ReactDOM.createRoot(container)
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
reportWebVitals()
