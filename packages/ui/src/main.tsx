import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isLinux, startPerfWatch } from './perf';
import './styles.css';

// Linux draws form controls (dropdowns, number spinners) itself and needs to
// be told the app is dark, or they come out white.
if (isLinux) document.documentElement.dataset.os = 'linux';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

startPerfWatch();
