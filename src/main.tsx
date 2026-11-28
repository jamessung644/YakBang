import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
import './accessibility.css';
import './phone.css';
import { AuthProvider } from './lib/auth';
import { MyMedicinesProvider } from './lib/my-medicines';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><AuthProvider><MyMedicinesProvider><App /></MyMedicinesProvider></AuthProvider></React.StrictMode>,
);
