import { createRoot } from 'react-dom/client';
import { assertAiModuleBoundary } from '@/src/ai';
import App from './App.tsx';
import './index.css';

assertAiModuleBoundary();

createRoot(document.getElementById('root')!).render(<App />);
