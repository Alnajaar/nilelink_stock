import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { I18nProvider } from './i18n/I18nProvider';
import { initI18n } from './i18n/i18n';
import { resolveInitialLanguage } from './i18n/preferences';
import './index.css';

async function bootstrap() {
  // The language has to be known before the first render so the document
  // direction, the fonts and every string are correct from the first paint.
  await initI18n(resolveInitialLanguage());

  createRoot(document.getElementById('root')!).render(
    <I18nProvider>
      <App />
    </I18nProvider>
  );
}

void bootstrap();
