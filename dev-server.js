// Run locally with:  npm run dev   (no install step: the project has no dependencies)
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/dev-app.js';

const port = Number(process.env.PORT || 3000);
createApp({ publicDir: fileURLToPath(new URL('./public/', import.meta.url)) }).listen(port, () => {
  console.log(`Twinfinder running at http://localhost:${port}`);
});
