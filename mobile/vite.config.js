import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootServerDir = path.resolve(__dirname, '../server');

export default defineConfig({
  root: __dirname,
  base: './',
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: '../services/httpClient.js',
        replacement: path.resolve(__dirname, 'src/services/mobileHttp.js')
      },
      {
        find: '../services/sessionStore.js',
        replacement: path.resolve(__dirname, 'src/services/mobileStore.js')
      },
      {
        find: path.resolve(rootServerDir, 'services/httpClient.js'),
        replacement: path.resolve(__dirname, 'src/services/mobileHttp.js')
      },
      {
        find: path.resolve(rootServerDir, 'services/sessionStore.js'),
        replacement: path.resolve(__dirname, 'src/services/mobileStore.js')
      },
      {
        find: 'cheerio',
        replacement: 'cheerio/slim'
      }
    ]
  },
  server: {
    port: 5174,
    fs: {
      allow: [path.resolve(__dirname, '..')]
    }
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true
  }
});
