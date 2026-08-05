import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './app'
import './styles.css'

const __root_element = document.getElementById('root')

if (!__root_element) {
  throw new Error('The playground root element is missing.')
}

createRoot(__root_element).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
