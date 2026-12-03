import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <ErrorBoundary level="app">
      <App />
    </ErrorBoundary>
    <Toaster
      position="top-right"
      containerStyle={{ top: 70, zIndex: 100000 }}
      toastOptions={{
        duration: 4000,
        style: {
          background: '#163f1a',
          color: '#dceedd',
          border: '1px solid #338a35',
          fontFamily: '"IBM Plex Sans", sans-serif',
          fontSize: '14px',
          zIndex: 100000,
        },
        success: { iconTheme: { primary: '#57a659', secondary: '#163f1a' } },
        error:   {
          iconTheme: { primary: 'var(--c-danger)', secondary: '#fff' },
          duration: 6000,
          style: {
            background: 'var(--c-danger-bg)',
            color: 'var(--c-danger)',
            border: '1px solid var(--c-danger)',
            fontFamily: '"IBM Plex Sans", sans-serif',
            fontSize: '14px',
          },
        },
      }}
    />
  </BrowserRouter>
)
