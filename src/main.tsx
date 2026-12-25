import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const rootEl = document.getElementById('root')!;
rootEl.setAttribute('data-ym-mounted', '1');
document.getElementById('ym-file-fallback')?.remove();
createRoot(rootEl).render(<App />);
