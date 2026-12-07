import './polyfills.js';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { installNativeFetchBridge } from './services/mobileHttp.js';
import App from './App.jsx';
import './styles.css';

// Patch global fetch on native Android so direct cross-origin adapter requests bypass WebView CORS
installNativeFetchBridge();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
