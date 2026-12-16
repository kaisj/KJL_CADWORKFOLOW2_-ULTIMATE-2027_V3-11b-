import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { themeEngine } from './design/ThemeRegistry';
import { workspacePrefs } from './design/WorkspacePrefs';
import './index.css';
import App from './App';

themeEngine.applyToDom();
workspacePrefs.applyToDom();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
