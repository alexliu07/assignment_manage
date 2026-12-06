import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { PreviewPage } from './components/PreviewPage.jsx';
import { IdePage } from './components/IdePage.jsx';
import './styles.css';

const pathname = window.location.pathname;

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {pathname === '/preview' ? (
      <PreviewPage />
    ) : pathname === '/ide' ? (
      <IdePage />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
