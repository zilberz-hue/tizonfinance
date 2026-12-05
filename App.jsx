/* Tizon Finance · the entry: draws the app (everything else is in core.jsx and screens/). */
import { createRoot } from 'react-dom/client';
import React from 'react';
import { App } from './core.jsx';

createRoot(document.getElementById('root')).render(<App />);
