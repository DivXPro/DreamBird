import React from 'react'
import {getWorkbench} from '@dreamerbird/core'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import extension from '@dreamerbird/r3f/dist/extension'
import App from '../src/App/App'

if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined') {
  void startWorkbench({usePersistentStorage: false})
    .then(() => getWorkbench())
    .then((studio) => studio.extend(extension))
}

export default function Home() {
  return <App></App>
}
